#!/bin/sh
# PID 1 in the real guest. No host mounts, network, or privilege emulation.
export PATH=/bin
mount -t devtmpfs devtmpfs /dev
exec </dev/console >/dev/console 2>&1
set -eu
finish() {
  result=$?
  trap - EXIT
  printf '\nVM_RESULT=%s\n' "$result"
  sync
  poweroff -f
}
trap finish EXIT
mount -t proc proc /proc
mount -t sysfs sysfs /sys
mount -t tmpfs -o mode=1777 tmpfs /tmp
for module in crc32c_generic crc16 mbcache jbd2 ext4 virtio_blk; do insmod "/modules/$module.ko"; done
mount -t ext4 -o acl /dev/vda /work
mkdir -p /work/payload /work/artifacts /home/alice /home/bob
chown 1001:1001 /home/alice
chown 1002:1002 /home/bob
export HOME=/root TMPDIR=/tmp
export QA_ARTIFACTS=/work/artifacts QA_WORK=/work QA_ALICE=1001 QA_BOB=1002
printf 'VM_READY\n'
uname -a
id
su alice -s /bin/sh -c id
su bob -s /bin/sh -c id
[ "$(id -u)" = 0 ]
[ "$(su alice -s /bin/sh -c 'id -u')" = 1001 ]
[ "$(su bob -s /bin/sh -c 'id -u')" = 1002 ]
[ "$(stat -f -c %T /work)" = ext2/ext3 ]
printf 'VM_FILESYSTEM=ext4\n'
awk '$2 == "/work" { print }' /proc/mounts
printf 'alice-private-canary\n' > /work/private
chown 1001:1001 /work/private
chmod 0644 /work/private
setfacl -m u:1002:--- /work/private
su alice -s /bin/sh -c 'cat /work/private'
if su bob -s /bin/sh -c 'cat /work/private' > /work/artifacts/denied.stdout 2> /work/artifacts/denied.stderr; then
  echo 'VM_ACL_UNEXPECTED_READ'
  exit 1
fi
[ ! -s /work/artifacts/denied.stdout ]
grep -q 'Permission denied' /work/artifacts/denied.stderr
printf 'VM_ACL_DENIED=1002\n'
setfacl -m u:1002:r-- /work/private
[ "$(su bob -s /bin/sh -c 'cat /work/private')" = alice-private-canary ]
printf 'VM_ACL_ALLOWED=1002\n'
setfacl -m u:1002:--- /work/private
getfacl -n /work/private > /work/artifacts/private.acl
cat /work/artifacts/private.acl
[ ! -e /projects/omo-webchat ]
[ "$(ls /sys/class/net)" = lo ]
ip link set lo up
cat /proc/mounts > /work/artifacts/mounts
cp /work/challenge /work/transport-proof
printf 'VM_TRANSPORT=virtio-block-only\n'
scenario=$(cat /work/scenario)
case "$scenario" in
  environment-smoke) ;;
  payload)
    tar -xf /work/payload.tar -C /work/payload
    cd /work/payload
    sh ./run.sh
    ;;
  *) exit 2 ;;
esac
printf 'VM_SCENARIO_OK=%s\n' "$scenario"
tar -cf /work/artifacts.tar -C /work/artifacts .
cd /
umount /work
