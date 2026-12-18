#!/usr/bin/env bash
# 生成自签 TLS 证书（仅用于内网/测试；公网请用 Let's Encrypt）
# 用法：bash deploy/gen-cert.sh [输出目录]
set -e
OUT="${1:-./certs}"
mkdir -p "$OUT"
openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -keyout "$OUT/cospace.key" -out "$OUT/cospace.crt" \
  -subj "/C=CN/ST=Local/L=Local/O=CoSpace/CN=cospace.local" \
  -addext "subjectAltName=DNS:cospace.local,DNS:localhost,IP:127.0.0.1"
chmod 600 "$OUT/cospace.key"
echo "已生成 $OUT/cospace.crt 与 $OUT/cospace.key"
echo "Nginx 配置中 ssl_certificate / ssl_certificate_key 指向这两个文件。"
