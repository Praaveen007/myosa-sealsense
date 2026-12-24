/*
 * sensor_test - day-one check of the MYOSA kit for SealSense
 *
 * Flash this FIRST when the kit arrives. Open the Serial Monitor at 115200.
 * It scans the I²C bus, reads every board once a second and tests the
 * lid switch, buzzer, LED and button, then prints PASS/FAIL for each part.
 *
 * Expected I²C addresses: 0x3C OLED, 0x39 APDS9960, 0x69 MPU6050, 0x77 BMP180
 */
#include <Wire.h>
#include <AccelAndGyro.h>
#include <BarometricPressure.h>
#include <LightProximityAndGesture.h>
#include <oled.h>

#define PIN_BUTTON      0
#define PIN_LED         2
#define PIN_BUZZER      25   // ESP32 DevKit: 25. MYOSA motherboard: 12
#define PIN_LID_SWITCH  33

AccelAndGyro Ag;
BarometricPressure Bp;
LightProximityAndGesture Lpg;
oLed display(SCREEN_WIDTH, SCREEN_HEIGHT);
bool okOled, okImu, okBmp, okApds;
bool sawLidOpen, sawLidClosed, sawButton;

static void scanI2C()
{
    Serial.println("\nI2C scan:");
    int n = 0;
    for (uint8_t a = 1; a < 127; a++) {
        Wire.beginTransmission(a);
        if (Wire.endTransmission() == 0) {
            const char *name = a == 0x3C ? "SSD1306 OLED" : a == 0x39 ? "APDS9960" :
                               (a == 0x68 || a == 0x69) ? "MPU6050" : a == 0x77 ? "BMP180" : "unknown";
            Serial.printf("  0x%02X  %s\n", a, name);
            n++;
        }
    }
    Serial.printf("  %d device(s) found\n", n);
}

void setup()
{
    Serial.begin(115200);
    delay(500);
    pinMode(PIN_BUTTON, INPUT_PULLUP);
    pinMode(PIN_LID_SWITCH, INPUT_PULLUP);
    pinMode(PIN_LED, OUTPUT);
    pinMode(PIN_BUZZER, OUTPUT);
    Wire.begin();
    Wire.setClock(100000);
    Serial.println("\n===== SealSense sensor test =====");
    scanI2C();

    okOled = display.begin();
    okImu  = Ag.begin();
    if (okImu) Ag.setFullScaleAccelRange(2);
    okBmp  = Bp.begin();
    okApds = Lpg.begin();
    if (okApds) { Lpg.enableGestureSensor(DISABLE); Lpg.enableAmbientLightSensor(DISABLE); }

    Serial.printf("\nbegin(): OLED %s  MPU6050 %s  BMP180 %s  APDS9960 %s\n",
                  okOled ? "OK" : "FAIL", okImu ? "OK" : "FAIL", okBmp ? "OK" : "FAIL", okApds ? "OK" : "FAIL");

    Serial.println("Buzzer + LED: 3 beeps now");
    for (int i = 0; i < 3; i++) {
        digitalWrite(PIN_BUZZER, HIGH); digitalWrite(PIN_LED, HIGH); delay(120);
        digitalWrite(PIN_BUZZER, LOW);  digitalWrite(PIN_LED, LOW);  delay(120);
    }
    Serial.println("\nNow: press and release the lid switch, press the BOOT button,");
    Serial.println("cover / uncover the light sensor, wave UP/DOWN/LEFT/RIGHT over it,");
    Serial.println("and shake / tilt the board. Type 'r' for the PASS/FAIL report.\n");
}

void loop()
{
    static uint32_t last = 0;
    bool lidOpen = digitalRead(PIN_LID_SWITCH) == HIGH;
    if (lidOpen) sawLidOpen = true; else sawLidClosed = true;
    if (digitalRead(PIN_BUTTON) == LOW) sawButton = true;

    if (okApds) {
        const char *g = Lpg.getGesture(false);
        if (strcmp(g, "NONE") && strcmp(g, "TIMEOUT") && strcmp(g, "ERROR")) Serial.printf("  gesture: %s\n", g);
    }

    if (Serial.available() && Serial.read() == 'r') {
        Serial.println("\n----- REPORT -----");
        Serial.printf("OLED        %s\n", okOled ? "PASS" : "FAIL - check cable / port");
        Serial.printf("MPU6050     %s\n", okImu ? "PASS" : "FAIL");
        Serial.printf("BMP180      %s\n", okBmp ? "PASS" : "FAIL");
        Serial.printf("APDS9960    %s\n", okApds ? "PASS" : "FAIL");
        Serial.printf("Lid switch  %s\n", (sawLidOpen && sawLidClosed) ? "PASS (saw open and closed)" : "NOT YET - press and release it");
        Serial.printf("Button      %s\n", sawButton ? "PASS" : "NOT YET - press BOOT");
        Serial.println("Buzzer/LED  check by ear and eye at start-up");
        Serial.println("------------------\n");
    }

    if (millis() - last < 1000) return;
    last = millis();

    float ax = NAN, ay = NAN, az = NAN, t = NAN, p = NAN, lux = NAN;
    if (okImu) { ax = Ag.getAccelX(false); ay = Ag.getAccelY(false); az = Ag.getAccelZ(false); }
    if (okBmp) { t = Bp.getTempC(false); p = Bp.getPressurePascal(false); }
    if (okApds) lux = Lpg.getAmbientLightLux(false);
    float g = sqrtf(ax * ax + ay * ay + az * az) / 981.0f;

    Serial.printf("a=(%6.0f,%6.0f,%6.0f) cm/s2 |a|=%.2f g  T=%.1f C  P=%.1f hPa  light=%.0f lux  lid=%s\n",
                  ax, ay, az, g, t, p / 100.0f, lux, lidOpen ? "OPEN" : "closed");

    if (okOled) {
        display.clearDisplay();
        display.setTextColor(SSD1306_WHITE);
        display.setTextSize(1);
        display.setCursor(0, 0);  display.print("SealSense test");
        display.setCursor(0, 12); display.printf("|a| %.2f g", g);
        display.setCursor(0, 22); display.printf("T %.1f C  P %.0f hPa", t, p / 100.0f);
        display.setCursor(0, 32); display.printf("Light %.0f lux", lux);
        display.setCursor(0, 42); display.printf("Lid %s", lidOpen ? "OPEN" : "closed");
        display.setCursor(0, 54); display.print("type r = report");
        display.display();
    }
}
