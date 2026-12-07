#!/usr/bin/env bash
# 零幕下载页部署脚本
# 用法：把 landing.tar.gz 和本脚本一起上传到服务器，然后执行
#   sudo bash deploy.sh
#
# 做的事：解压页面 → 把下载按钮改成本机路径 → 从 GitHub 拉安装包 → 校验 SHA256
# 不做的事：不动 nginx 配置、不申请证书，这两步按 deploy/nginx.conf 的注释手动来

set -euo pipefail

siteDir=/var/www/zeromu
version=2.0.41
setupName="zeromu-${version}-Setup.exe"
expectedSha="8943b7245f116397bb279a1be9f51fa1e11067860606f5d8e21f5616aeba945a"
releaseBase="https://github.com/Geng0214/ZeroMu-Desktop/releases/download/v${version}"

echo "1/4 准备目录"
mkdir -p "${siteDir}/downloads"

echo "2/4 解压页面"
tar -xzf landing.tar.gz -C "${siteDir}"

# 页面默认指向 GitHub；部署到自己服务器后改为本机相对路径，
# 这样国内用户直接从你的机器下载，不再经过 GitHub。
sed -i "s#${releaseBase}/${setupName}#/downloads/${setupName}#g" "${siteDir}/index.html"

echo "3/4 从 GitHub 拉取安装包（服务器到 GitHub 通常比本地快得多）"
if [ ! -f "${siteDir}/downloads/${setupName}" ]; then
  curl -fL --retry 3 --retry-delay 5 \
    -o "${siteDir}/downloads/${setupName}" \
    "${releaseBase}/${setupName}"
else
  echo "已存在，跳过下载"
fi

echo "4/4 校验完整性"
echo "${expectedSha}  ${siteDir}/downloads/${setupName}" | sha256sum -c -

echo
echo "完成。站点文件位于 ${siteDir}"
echo "安装包大小：$(du -h "${siteDir}/downloads/${setupName}" | cut -f1)"
echo
echo "下一步："
echo "  1. 把 deploy/nginx.conf 复制到 /etc/nginx/conf.d/zeromu.conf"
echo "  2. 按注释修改 listen 端口与 server_name"
echo "  3. nginx -t && systemctl reload nginx"
