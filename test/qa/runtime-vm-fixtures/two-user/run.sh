#!/bin/sh
set -eu

[ "$(id -u)" = 0 ]
mkdir -p /usr/bin /work/qa
ln -sfn /bin/setfacl /usr/bin/setfacl
ln -sfn /bin/getfacl /usr/bin/getfacl
chmod 1777 /work/qa
export TMPDIR=/work/qa TMP=/work/qa TEMP=/work/qa

alice=omo-u-aaaaaaaaaa
bob=omo-u-bbbbbbbbbb
alice_uid=20001
bob_uid=20002
server=webchat
server_uid=1003
if ! grep -q "^$server:" /etc/passwd; then
  printf '%s:x:%s:%s:QA server:/home/%s:/bin/sh\n' "$server" "$server_uid" "$server_uid" "$server" >> /etc/passwd
fi
if ! grep -q "^$server:" /etc/group; then
  printf '%s:x:%s:\n' "$server" "$server_uid" >> /etc/group
fi
mkdir -p "/home/$server"
chown -R "$server_uid:$server_uid" "/home/$server"
if ! grep -q "^$alice:" /etc/passwd; then
  printf '%s:x:%s:%s:QA Alice:/home/omo/%s:/bin/sh\n' "$alice" "$alice_uid" "$alice_uid" "$alice" >> /etc/passwd
fi
if ! grep -q "^$bob:" /etc/passwd; then
  printf '%s:x:%s:%s:QA Bob:/home/omo/%s:/bin/sh\n' "$bob" "$bob_uid" "$bob_uid" "$bob" >> /etc/passwd
fi
if ! grep -q "^$alice:" /etc/group; then
  printf '%s:x:%s:\n' "$alice" "$alice_uid" >> /etc/group
fi
if ! grep -q "^$bob:" /etc/group; then
  printf '%s:x:%s:\n' "$bob" "$bob_uid" >> /etc/group
fi
for user in "$alice" "$bob"; do
  mkdir -p "/home/omo/$user/.omo/agent/sessions"
done
chown -R "$alice_uid:$alice_uid" "/home/omo/$alice"
chown -R "$bob_uid:$bob_uid" "/home/omo/$bob"
export QA_ALICE="$alice_uid" QA_BOB="$bob_uid"

test_name=TestRuntimePrivacyReplayKeepsRealUIDsOutOfPrivateBoundaries
if ./supervisor-red.test -test.run "^${test_name}$" -test.count=1 -test.v > "$QA_ARTIFACTS/acl-red.log" 2>&1; then
  echo "mutated supervisor unexpectedly preserved private UID access"
  exit 1
fi
if ! grep -F "Bob read private canary" "$QA_ARTIFACTS/acl-red.log" >/dev/null; then
  cat "$QA_ARTIFACTS/acl-red.log"
  echo "mutant failed for a reason other than Bob reading the private canary"
  exit 1
fi

./supervisor.test -test.run "^${test_name}$" -test.count=1 -test.v > "$QA_ARTIFACTS/acl-green.log" 2>&1
chown "$server_uid:$server_uid" "$QA_ARTIFACTS"
cat "$QA_ARTIFACTS/acl-red.log"
cat "$QA_ARTIFACTS/acl-green.log"
