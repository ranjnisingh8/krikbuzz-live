#!/bin/bash
# Lets the internet connection you use now, and only that one, log in to the server (port 22).
# Run it when login times out: home and mobile connections change address. From Git Bash:
#   bash deploy/allow-login.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
exe="$(command -v aws || echo "$LOCALAPPDATA/Programs/Amazon/AWSCLIV2/aws.exe")"
aws() { "$exe" --profile krikbuzz --region ap-south-1 --no-cli-pager "$@" | tr -d '\r'; }
group=$(aws ec2 describe-security-groups --group-names krikbuzz-web --query 'SecurityGroups[0].GroupId' --output text)
now="$(curl -4 -fsS https://checkip.amazonaws.com)/32"
old=$(aws ec2 describe-security-groups --group-ids "$group" --query 'SecurityGroups[0].IpPermissions[?FromPort==`22`].IpRanges[].CidrIp' --output text)
[ "$old" = "$now" ] && { echo "Already allowed."; exit; }
for range in $old; do
  aws ec2 revoke-security-group-ingress --group-id "$group" --protocol tcp --port 22 --cidr "$range" --query Return
done
aws ec2 authorize-security-group-ingress --group-id "$group" --query Return \
  --ip-permissions "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$now,Description=owner}]"
echo "This connection may log in now."
