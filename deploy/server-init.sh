#!/bin/bash
# Runs once, as root, when the server first starts (Ubuntu 24.04). Holds no secrets: AWS keeps
# this text readable to anything on the server.
set -eux
export DEBIAN_FRONTEND=noninteractive
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
apt-get update
apt-get install -y docker.io docker-buildx docker-compose-v2
systemctl enable --now docker
usermod -aG docker ubuntu
install -d -o ubuntu -g ubuntu /srv/krikbuzz
touch /srv/krikbuzz/.ready
