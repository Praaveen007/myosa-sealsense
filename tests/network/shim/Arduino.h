/* Just enough of Arduino, FreeRTOS and LittleFS to run the seal's network code
 * and the unchanged PubSubClient library on a PC. Only for tests. */
#pragma once
#include <atomic>
#include <chrono>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

typedef bool boolean;
typedef uint8_t byte;
#define PROGMEM
#define pgm_read_byte_near(p) (*(const uint8_t *)(p))
inline unsigned long millis() { using namespace std::chrono; static auto t0 = steady_clock::now(); return (unsigned long)duration_cast<milliseconds>(steady_clock::now() - t0).count() + 1; }
inline void yield() { std::this_thread::yield(); }

struct Print { virtual size_t write(uint8_t) = 0; virtual size_t write(const uint8_t *, size_t) { return 0; } virtual ~Print() {} };
struct Stream : Print { virtual int available() = 0; virtual int read() = 0; virtual int peek() = 0; virtual void flush() {} };
struct IPAddress { uint32_t a = 0; IPAddress() {} IPAddress(uint8_t, uint8_t, uint8_t, uint8_t) {} std::string toString() const { return "127.0.0.1"; } };
struct Client : Stream {
    virtual int connect(IPAddress, uint16_t) = 0;
    virtual int connect(const char *, uint16_t) = 0;
    virtual int read(uint8_t *, size_t) = 0;
    virtual void stop() = 0;
    virtual uint8_t connected() = 0;
    virtual operator bool() = 0;
    using Stream::read;
};

/* ---- FreeRTOS */
typedef std::mutex *SemaphoreHandle_t;
#define portMAX_DELAY 0
#define pdMS_TO_TICKS(x) (x)
inline SemaphoreHandle_t xSemaphoreCreateMutex() { return new std::mutex; }
inline void xSemaphoreTake(SemaphoreHandle_t m, int) { m->lock(); }
inline void xSemaphoreGive(SemaphoreHandle_t m) { m->unlock(); }
inline void vTaskDelay(int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }

/* ---- files */
#define FILE_READ "r"
#define FILE_APPEND "a"
struct File {
    FILE *f = nullptr;
    explicit operator bool() const { return f; }
    bool seek(size_t n) { return !fseek(f, (long)n, SEEK_SET); }
    size_t read(uint8_t *p, size_t n) { return fread(p, 1, n, f); }
    size_t write(const uint8_t *p, size_t n) { return fwrite(p, 1, n, f); }
    size_t size() { struct stat s; return fstat(fileno(f), &s) ? 0 : (size_t)s.st_size; }
    void close() { if (f) fclose(f); f = nullptr; }
};
struct { std::string dir; std::string at(const char *p) { return dir + p; }
    File open(const char *p, const char *m) { File f; f.f = fopen(at(p).c_str(), m); return f; }
    bool exists(const char *p) { return !access(at(p).c_str(), F_OK); } } static LittleFS;
struct Preferences { static std::map<std::string, std::string> &m() { static std::map<std::string, std::string> x; return x; }
    void begin(const char *, bool) {} void end() {}
    std::string getString(const char *k, const char *d) { return m().count(k) ? m()[k] : d; }
    uint16_t getUShort(const char *k, uint16_t d) { return m().count(k) ? (uint16_t)atoi(m()[k].c_str()) : d; }
    void putString(const char *k, const char *v) { m()[k] = v; }
    void putUShort(const char *k, uint16_t v) { m()[k] = std::to_string(v); } };
struct { void printf(const char *f, ...) { va_list a; va_start(a, f); vprintf(f, a); va_end(a); fflush(stdout); }
    void println(const char *s) { puts(s); fflush(stdout); } } static Serial;
inline void configTime(long, int, const char *) {}

/* ---- Wi-Fi: only on and off */
#define WL_CONNECTED 3
#define WIFI_STA 1
#define WIFI_OFF 0
struct FakeWifi { std::atomic<bool> air{true}, joined{false}; std::atomic<int> begins{0};
    void mode(int m) { if (!m) joined = false; }
    void begin(const char *, const char *) { begins++; joined = air.load(); }
    void disconnect() { joined = false; }
    int status() { if (!air) joined = false; return joined ? WL_CONNECTED : 6; }
    IPAddress localIP() { return IPAddress(); }
    int RSSI() { return -50; } };
static FakeWifi WiFi;
