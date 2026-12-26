#!/bin/sh
# 更新线上的页面和程序。数据（data/、p/）和观看记录由服务器自己维护，这里不碰。
set -eu
cd "$(dirname "$0")/.."
host=${1:-bj}
python3 -m unittest server/test_api.py server/test_sync.py
(cd web && npm run build)
rsync -a --delete --exclude __pycache__ server seed deploy "$host:/opt/ufc-legends/"
# 先传带指纹的资源，再换首页，访问中的人不会缺文件
rsync -a --exclude index.html web/dist/ "$host:/var/www/html/ufc-legends/"
rsync -a web/dist/index.html "$host:/var/www/html/ufc-legends/"
ssh "$host" 'sudo cp /opt/ufc-legends/deploy/*.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl restart ufc-legends-api ufc-legends-sync && sleep 2 && systemctl is-active ufc-legends-api ufc-legends-sync'
