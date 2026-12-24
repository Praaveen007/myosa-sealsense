/* The seal's network task, cut out of sealsense.ino by run.sh, against a real
 * MQTT broker on this PC. Checks that every record arrives, once and in order,
 * also after a lost connection, and that nothing here can hold up the seal. */
#include "Arduino.h"
#include "PubSubClient.h"
extern "C" {
#include "sealcrypto.h"
#include "seallog.h"
}
#include <vector>

#define WIFI_SSID "lab"
#define WIFI_PASS ""
#define MQTT_HOST "127.0.0.1"
#define MQTT_USER ""
#define MQTT_PASS ""
#define MQTT_TOPIC_BASE "sealsense"
#define NTP_SERVER "x"
#define USE_BLE 1
#define LOG_PATH "/seal.log"
#define CKPT_PATH "/ckpt.log"
static uint16_t brokerPort = 1884;
#define MQTT_PORT brokerPort

struct WiFiClient : Client {                       /* a TCP socket with the timeouts of the ESP32's */
    int s = -1;
    int connect(IPAddress, uint16_t p) override { return connect("127.0.0.1", p); }
    int connect(const char *h, uint16_t p) override {
        stop();
        sockaddr_in a = {}; a.sin_family = AF_INET; a.sin_port = htons(p); inet_pton(AF_INET, h, &a.sin_addr);
        s = socket(AF_INET, SOCK_STREAM, 0);
        fcntl(s, F_SETFL, O_NONBLOCK);
        ::connect(s, (sockaddr *)&a, sizeof a);
        pollfd q = { s, POLLOUT, 0 }; int e = 1; socklen_t l = sizeof e;
        if (poll(&q, 1, 3000) != 1 || getsockopt(s, SOL_SOCKET, SO_ERROR, &e, &l) || e) { stop(); return 0; }
        return 1;
    }
    size_t write(uint8_t c) override { return write(&c, 1); }
    size_t write(const uint8_t *p, size_t n) override { if (s < 0) return 0; ssize_t r = ::send(s, p, n, MSG_NOSIGNAL); if (r < 0) { stop(); return 0; } return (size_t)r; }
    int available() override { int n = 0; if (s >= 0) ioctl(s, FIONREAD, &n); return n; }
    int read() override { uint8_t c; return read(&c, 1) == 1 ? c : -1; }
    int read(uint8_t *p, size_t n) override { return s < 0 ? -1 : (int)recv(s, p, n, 0); }
    int peek() override { uint8_t c; return s >= 0 && recv(s, &c, 1, MSG_PEEK) == 1 ? c : -1; }
    void stop() override { if (s >= 0) ::close(s); s = -1; }
    uint8_t connected() override { if (s < 0) return 0; char c; ssize_t r = recv(s, &c, 1, MSG_PEEK | MSG_DONTWAIT); if (r == 0 || (r < 0 && errno != EAGAIN)) { stop(); return 0; } return 1; }
    operator bool() override { return s >= 0; }
};

static ss_hmac_key hkey;
static seal_chain chain;
static std::atomic<uint32_t> logged{0}, signatures{0};
static void liveJson(char *out, size_t n) { snprintf(out, n, "{\"st\":\"INTACT\",\"n\":%lu}", (unsigned long)(chain.next_counter - 1)); }

#include "extracted.h"                              /* toHex, readRecord and the network section */

static int fails = 0;
static void check(const char *name, bool ok, const std::string &extra = "") { printf("%s %s  %s\n", ok ? "ok  " : "FAIL", name, extra.c_str()); fflush(stdout); fails += !ok; }
static void nap(int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }

static void writeRecord()                          /* what logEvent() does */
{
    uint8_t rec[REC_LEN], tag[TAG_LEN];
    int16_t v[4] = { 1, 2, 3, 4 };
    uint32_t c = seal_append(&chain, &hkey, 1800000000u + chain.next_counter, c == 0 ? EV_ARMED : EV_HEARTBEAT, v, rec, tag);
    File f = LittleFS.open(LOG_PATH, FILE_APPEND);
    f.write(rec, REC_LEN); f.write(tag, TAG_LEN); f.close();
    logged = chain.next_counter;
}
static void writeSignature(uint32_t ctr)
{
    uint8_t c[68] = {}; put_be32(c, ctr); c[67] = 0x5a;
    File f = LittleFS.open(CKPT_PATH, FILE_APPEND); f.write(c, 68); f.close();
    signatures++;
}

/* the control room */
static std::vector<uint32_t> got;
static std::mutex gotLock;
static int lives = 0, sigs = 0, wrong = 0;
static void onRoom(char *topic, uint8_t *p, unsigned int n)
{
    std::lock_guard<std::mutex> l(gotLock);
    std::string t = topic, m((char *)p, n);
    if (t.find("/live") != std::string::npos) { lives++; return; }
    if (t.find("/ckpt") != std::string::npos) { sigs += m.find("\"ctr\":") == 1 && m.size() > 140; return; }
    size_t a = m.find("\"rec\":\"") + 7, b = m.find("\"tag\":\"") + 7;
    uint8_t rec[REC_LEN], tag[TAG_LEN], want[TAG_LEN];
    for (int i = 0; i < REC_LEN; i++) rec[i] = (uint8_t)std::stoi(m.substr(a + 2 * i, 2), nullptr, 16);
    for (int i = 0; i < TAG_LEN; i++) tag[i] = (uint8_t)std::stoi(m.substr(b + 2 * i, 2), nullptr, 16);
    ss_hmac_mid(&hkey, rec, REC_LEN, want);
    if (memcmp(want, tag, TAG_LEN)) wrong++;
    got.push_back(get_be32(rec + 4));
}
static bool inOrder(uint32_t from, uint32_t to)     /* got == from .. to-1, once each */
{
    std::lock_guard<std::mutex> l(gotLock);
    if (got.size() != to - from) return false;
    for (uint32_t i = from; i < to; i++) if (got[i - from] != i) return false;
    return true;
}
static std::string seen() { std::lock_guard<std::mutex> l(gotLock); return got.empty() ? "nothing" : std::to_string(got.size()) + " records, " + std::to_string(got.front()) + " to " + std::to_string(got.back()); }

int main(int, char **argv)
{
    char dir[] = "/tmp/sealnetXXXXXX";
    LittleFS.dir = mkdtemp(dir);
    brokerPort = (uint16_t)atoi(argv[1]);
    uint8_t key[32]; for (int i = 0; i < 32; i++) key[i] = (uint8_t)i;
    ss_hmac_load_key(&hkey, key, 32);
    memset(&chain, 0, sizeof chain); chain.dev_id = 0x5ea15e05;
    snprintf(devHex, sizeof devHex, "%08lx", (unsigned long)chain.dev_id);

    WiFiClient c2; PubSubClient room(c2);
    room.setBufferSize(512); room.setServer("127.0.0.1", brokerPort); room.setCallback(onRoom);
    if (!room.connect("room")) { printf("no MQTT broker on port %u\n", brokerPort); return 2; }
    room.subscribe("sealsense/5ea15e05/rec"); room.subscribe("sealsense/5ea15e05/ckpt"); room.subscribe("sealsense/5ea15e05/live");
    std::atomic<bool> stop{false}; std::atomic<const char *> order{nullptr};
    std::thread ears([&] { while (!stop) { room.loop(); const char *o = order.exchange(nullptr); if (o) room.publish("sealsense/5ea15e05/cmd", o); nap(2); } });

    for (int i = 0; i < 30; i++) writeRecord();            /* a log from before the start */
    writeSignature(7);
    loadNetwork();
    netLock = xSemaphoreCreateMutex();
    logged = pubNext = chain.next_counter; signatures = sigNext = 1;
    mqtt.setBufferSize(512); mqtt.setSocketTimeout(5); mqtt.setCallback(onMqtt);
    std::thread(netTask, nullptr).detach();
    nap(700);
    check("after a start, old records stay quiet until somebody asks", got.empty() && mqttUp);

    for (int i = 0; i < 10; i++) { writeRecord(); nap(15); }
    nap(400);
    check("new records arrive once and in order", inOrder(30, 40), seen());
    writeSignature(39); nap(200);
    check("a hand-over signature follows", sigs == 1);

    { std::lock_guard<std::mutex> l(gotLock); got.clear(); sigs = 0; }
    order = "SYNC 0"; nap(1500);
    check("the control room can ask for everything again", inOrder(0, 40) && sigs == 2, seen());
    { std::lock_guard<std::mutex> l(gotLock); got.clear(); }
    order = "SYNC 0"; nap(600);
    check("but not all the time", got.empty(), seen());
    order = "DISARM 00"; nap(100);

    WiFi.air = false; nap(600);
    for (int i = 0; i < 25; i++) writeRecord();
    check("without Wi-Fi nothing is lost or sent", got.empty() && !mqttUp);
    WiFi.air = true; netChanged = true; nap(1500);
    check("records written offline follow later", inOrder(40, 65), seen());

    /* a broker that takes the call and then says nothing: the worst case */
    int trap = socket(AF_INET, SOCK_STREAM, 0); sockaddr_in a = {}; a.sin_family = AF_INET; a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bind(trap, (sockaddr *)&a, sizeof a); ::listen(trap, 5); socklen_t l = sizeof a; getsockname(trap, (sockaddr *)&a, &l);
    { std::lock_guard<std::mutex> g(gotLock); got.clear(); }
    setNetwork(nullptr, nullptr, "127.0.0.1", ntohs(a.sin_port));
    unsigned long worst = 0, t = millis(), end = t + 7000; int n = 0;
    while (millis() < end) { if (++n % 100 == 0) writeRecord(); serviceLive(); nap(1); unsigned long u = millis(); if (u - t > worst) worst = u - t; t = u; }
    check("a silent broker never holds up the seal", worst < 60 && !mqttUp, "longest pause " + std::to_string(worst) + " ms");
    uint32_t have = chain.next_counter;
    setNetwork(nullptr, nullptr, "127.0.0.1", brokerPort);
    for (int i = 0; i < 120 && !inOrder(65, have); i++) nap(100);
    check("back at the right broker, everything arrives", inOrder(65, have), seen());
    { unsigned long u = millis(); int l0 = lives; while (millis() - u < 6500) { serviceLive(); nap(5); } check("the readings come every 3 seconds", lives - l0 >= 2 && lives - l0 <= 3); }
    check("every signature was right", !wrong);
    stop = true; ears.join();
    std::string rm = std::string("rm -rf ") + dir; if (system(rm.c_str())) {}
    printf("\n%s\n", fails ? "FAILED" : "all network tests passed");
    fflush(stdout); _exit(fails ? 1 : 0);
}
