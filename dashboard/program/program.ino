// ESP32 WROOM
// Capteur MH DO -> GPIO4
// LED rouge -> GPIO23
// LED verte -> GPIO2
// Buzzer -> GPIO22

#include <WiFi.h>
#include <HTTPClient.h>
#include <esp_system.h>
#include <mbedtls/gcm.h>
#include <mbedtls/base64.h>
#include <cstdlib>
#include <cstring>

#if __has_include("secrets.h")
#include "secrets.h"
#else
#define WIFI_SSID "Ooredoo1F11778"
#define WIFI_PASSWORD "111111111"
#define DASHBOARD_URL "http://192.168.1.100:8000/api/telemetry/encrypted"
#define DEVICE_ID "esp32-wroom-01"
#define AES_KEY_HEX "6037de3c586d33cddeb743868ca3fffb08f7897fd69793e9c81def3fc36b6a4e"
#endif

const int CAPTEUR_DO = 4;
const int LED_ROUGE = 23;
const int LED_VERTE = 2;
const int BUZZER = 22;
const char *const AAD = "wei-huan-telemetry-v1";
const size_t NONCE_SIZE = 12;
const size_t TAG_SIZE = 16;

// Hypothèse : DO passe à LOW quand la fourche détecte quelque chose.
// Si c'est inversé sur ton module, remplace LOW par HIGH.
const int NIVEAU_DETECTION = HIGH;

// true = buzzer passif ; false = buzzer actif.
const bool BUZZER_PASSIF = true;

int ancienneAlarme = -1;
volatile bool etatDetection = false;

bool lireCleAES(uint8_t cle[32]) {
  if (strlen(AES_KEY_HEX) != 64) return false;
  for (size_t i = 0; i < 32; ++i) {
    char octet[3] = { AES_KEY_HEX[i * 2], AES_KEY_HEX[i * 2 + 1], '\0' };
    char *fin = nullptr;
    unsigned long valeur = strtoul(octet, &fin, 16);
    if (fin != octet + 2) return false;
    cle[i] = static_cast<uint8_t>(valeur);
  }
  return true;
}

bool encoderBase64(const uint8_t *entree, size_t longueur, String &sortie) {
  size_t capacite = 4 * ((longueur + 2) / 3) + 1;
  unsigned char *tampon = new unsigned char[capacite];
  if (!tampon) return false;
  size_t longueurEncodee = 0;
  int resultat = mbedtls_base64_encode(tampon, capacite, &longueurEncodee, entree, longueur);
  if (resultat == 0) {
    tampon[longueurEncodee] = '\0';
    sortie = reinterpret_cast<char *>(tampon);
  }
  delete[] tampon;
  return resultat == 0;
}

bool creerEnveloppe(String &enveloppe) {
  uint8_t cle[32];
  if (!lireCleAES(cle)) return false;

  String clair = "{\"deviceId\":\"" DEVICE_ID "\",\"detected\":";
  clair += etatDetection ? "true}" : "false}";

  const size_t longueurClaire = clair.length();
  if (longueurClaire > 96) return false;
  uint8_t nonce[NONCE_SIZE];
  uint8_t tag[TAG_SIZE];
  uint8_t chiffre[96];
  esp_fill_random(nonce, sizeof(nonce));

  mbedtls_gcm_context contexte;
  mbedtls_gcm_init(&contexte);
  int resultat = mbedtls_gcm_setkey(&contexte, MBEDTLS_CIPHER_ID_AES, cle, 256);
  if (resultat == 0) {
    resultat = mbedtls_gcm_crypt_and_tag(
      &contexte, MBEDTLS_GCM_ENCRYPT, longueurClaire,
      nonce, sizeof(nonce), reinterpret_cast<const uint8_t *>(AAD), strlen(AAD),
      reinterpret_cast<const uint8_t *>(clair.c_str()), chiffre, sizeof(tag), tag);
  }
  mbedtls_gcm_free(&contexte);
  memset(cle, 0, sizeof(cle));
  if (resultat != 0) return false;

  uint8_t scelle[96 + TAG_SIZE];
  memcpy(scelle, chiffre, longueurClaire);
  memcpy(scelle + longueurClaire, tag, sizeof(tag));

  String nonce64, chiffre64;
  if (!encoderBase64(nonce, sizeof(nonce), nonce64) ||
      !encoderBase64(scelle, longueurClaire + sizeof(tag), chiffre64)) return false;
  enveloppe = "{\"version\":1,\"nonce\":\"" + nonce64 +
              "\",\"ciphertext\":\"" + chiffre64 + "\"}";
  return true;
}

void envoyerTelemetry() {
  String enveloppe;
  if (!creerEnveloppe(enveloppe)) {
    Serial.println("Erreur: clé AES invalide ou chiffrement impossible");
    return;
  }

  HTTPClient http;
  http.setTimeout(2500);
  if (!http.begin(DASHBOARD_URL)) {
    Serial.println("Erreur: URL du dashboard invalide");
    return;
  }
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(enveloppe);
  Serial.printf("Dashboard HTTP: %d\n", code);
  http.end();
}

void tacheTelemetry(void *parametres) {
  (void)parametres;
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  for (;;) {
    if (WiFi.status() == WL_CONNECTED) {
      envoyerTelemetry();
      vTaskDelay(pdMS_TO_TICKS(2000));
    } else {
      vTaskDelay(pdMS_TO_TICKS(5000));
      if (WiFi.status() != WL_CONNECTED) WiFi.reconnect();
    }
  }
}

void reglerBuzzer(bool alarme) {
  if (BUZZER_PASSIF) {
    if (alarme) {
      tone(BUZZER, 2000);  // Son continu
    } else {
      noTone(BUZZER);
    }
  } else {
    digitalWrite(BUZZER, alarme ? HIGH : LOW);
  }
}

void setup() {
  Serial.begin(115200);

  pinMode(CAPTEUR_DO, INPUT_PULLUP);
  pinMode(LED_ROUGE, OUTPUT);
  pinMode(LED_VERTE, OUTPUT);
  pinMode(BUZZER, OUTPUT);

  digitalWrite(LED_ROUGE, LOW);
  digitalWrite(LED_VERTE, LOW);
  digitalWrite(BUZZER, LOW);

  Serial.println("Systeme de detection demarre");
  if (strlen(WIFI_SSID) && strlen(DASHBOARD_URL) && strlen(AES_KEY_HEX) == 64) {
    xTaskCreatePinnedToCore(tacheTelemetry, "telemetry", 8192, nullptr, 1, nullptr, 0);
  } else {
    Serial.println("Telemetry chiffree desactivee: configurez secrets.h");
  }
}

void loop() {
  int etatDO = digitalRead(CAPTEUR_DO);
  bool detecte = (etatDO == NIVEAU_DETECTION);
  etatDetection = detecte;
  bool alarme = !detecte;

  // Fourche vide : rouge et buzzer.
  // Objet détecté : vert, buzzer arrêté.
  digitalWrite(LED_ROUGE, alarme ? HIGH : LOW);
  digitalWrite(LED_VERTE, detecte ? HIGH : LOW);

  if (alarme != ancienneAlarme) {
    reglerBuzzer(alarme);
    ancienneAlarme = alarme;

    Serial.print("DO=");
    Serial.print(etatDO == HIGH ? "HIGH" : "LOW");
    Serial.println(alarme
      ? " | RIEN DETECTE : rouge ON, buzzer ON"
      : " | DETECTION : vert ON, buzzer OFF");
  }

  delay(10);
}