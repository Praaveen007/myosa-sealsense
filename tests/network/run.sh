#!/bin/sh
# Runs the seal's network code on the PC against a real MQTT broker.
#   PUBSUB=<folder of the PubSubClient library>/src  PORT=1883  sh tests/network/run.sh
# Needs g++ and a broker on this PC, for example: mosquitto -p 1883
set -e
cd "$(dirname "$0")"
F=../../firmware/sealsense
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
{ sed -n '/^static void toHex(/,/^}/p' $F/sealsense.ino
  sed -n '/^static bool readRecord(/,/^}/p' $F/sealsense.ino
  sed -n '/^\/\* =* network$/,/^\/\* =* BLE$/p' $F/sealsense.ino | sed -e '$d' -e 's/^#if USE_WIFI$/#if 1/'
} > "$T/extracted.h"
g++ -std=c++17 -O1 -g -DESP32 -w -Ishim -I"$T" -I$F -I"$PUBSUB" -c test_network.cpp -o "$T/test.o"
g++ -std=c++17 -O1 -DESP32 -w -Ishim -I"$PUBSUB" -c "$PUBSUB/PubSubClient.cpp" -o "$T/pubsub.o"
for f in sealcrypto seallog; do gcc -O2 -std=c99 -c $F/$f.c -o "$T/$f.o"; done
g++ -o "$T/test" "$T"/*.o -lpthread
"$T/test" "${PORT:-1883}"
