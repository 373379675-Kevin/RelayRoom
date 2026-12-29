#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PORT=4317
url="http://127.0.0.1:$PORT/"
relayroom_online() {
  /usr/bin/curl -fsS --max-time 2 --noproxy '*' "$url" 2>/dev/null | /usr/bin/grep -q '<title>RelayRoom · 接力室</title>'
}
if relayroom_online; then
  echo "接力室正在运行，正在打开 $url"
  /usr/bin/open "$url"
  exit 0
fi
runtime=""
for candidate in "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node /Applications/Codex.app/Contents/Resources/node; do
  if [ -x "$candidate" ] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0])>=24?0:1)' 2>/dev/null; then
    runtime="$candidate"
    break
  fi
done
if [ -z "$runtime" ]; then
  echo '请从 https://nodejs.org/ 安装 Node.js 24 或更高版本，然后重新双击此文件。'
  exit 1
fi
echo '启动后会自动打开浏览器。使用时保留本窗口，按 Control + C 停止服务。'
(
  for ((i=0;i<50;i++)); do
    if relayroom_online; then
      /usr/bin/open "$url"
      exit 0
    fi
    sleep 0.2
  done
) &
exec "$runtime" server.mjs
