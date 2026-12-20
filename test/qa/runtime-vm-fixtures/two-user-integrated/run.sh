#!/bin/sh
set -eu

[ "$(id -u)" = 0 ]

payload=/work/payload
evidence=/work/artifacts
qa=/work/qa
toolroot=$qa/tools
engine=$qa/engine
mkdir -p "$evidence" "$toolroot/lib" "$toolroot/git-core" "$toolroot/git-templates"
mkdir -p /usr/local/bin /usr/bin /usr/sbin /bin
ln -sfn /bin/setfacl /usr/bin/setfacl
ln -sfn /bin/getfacl /usr/bin/getfacl
cp -a "$payload/tools/lib/." "$toolroot/lib/"
chmod 0755 "$toolroot" "$toolroot/lib"
chmod 0644 "$toolroot/lib/"*.so*
export LD_LIBRARY_PATH="$toolroot/lib"

cp "$payload/tools/bin/node" /usr/local/bin/node.real
cp "$payload/tools/bin/git" /usr/local/bin/git.real
cp "$payload/tools/bin/bash" /bin/bash.real
cat > /usr/local/bin/node <<'EOF'
#!/bin/sh
LD_LIBRARY_PATH=/work/qa/tools/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
export LD_LIBRARY_PATH
exec /usr/local/bin/node.real "$@"
EOF
cat > /usr/local/bin/git <<'EOF'
#!/bin/sh
LD_LIBRARY_PATH=/work/qa/tools/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
export LD_LIBRARY_PATH
export GIT_EXEC_PATH=/work/qa/tools/git-core
export GIT_TEMPLATE_DIR=/work/qa/tools/git-templates
exec /usr/local/bin/git.real "$@"
EOF
cat > /bin/bash <<'EOF'
#!/bin/sh
LD_LIBRARY_PATH=/work/qa/tools/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
export LD_LIBRARY_PATH
exec /bin/bash.real "$@"
EOF
chmod 0755 /usr/local/bin/node /usr/local/bin/node.real /usr/local/bin/git /usr/local/bin/git.real /bin/bash /bin/bash.real
for name in useradd groupadd userdel usermod; do
  cp "$payload/tools/sbin/$name" "/usr/sbin/$name.real"
  printf '#!/bin/sh\nLD_LIBRARY_PATH=/work/qa/tools/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}\nexport LD_LIBRARY_PATH\nexec /usr/sbin/%s.real "$@"\n' "$name" > "/usr/sbin/$name"
  chmod 0755 "/usr/sbin/$name" "/usr/sbin/$name.real"
done
cp "$payload/tools/bin/gpasswd" /usr/bin/gpasswd.real
printf '#!/bin/sh\nLD_LIBRARY_PATH=/work/qa/tools/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}\nexport LD_LIBRARY_PATH\nexec /usr/bin/gpasswd.real "$@"\n' > /usr/bin/gpasswd
chmod 0755 /usr/bin/gpasswd /usr/bin/gpasswd.real
cp -a "$payload/tools/git-core/." "$toolroot/git-core/"
cp -a "$payload/tools/git-templates/." "$toolroot/git-templates/"
chmod -R 0755 "$toolroot/git-core" "$toolroot/git-templates"
export PATH=/usr/local/bin:/usr/bin:/usr/sbin:/bin
export GIT_EXEC_PATH="$toolroot/git-core"
export GIT_TEMPLATE_DIR="$toolroot/git-templates"
export TMPDIR=$qa/tmp TMP=$qa/tmp TEMP=$qa/tmp
mkdir -p "$TMPDIR"

server=webchat
server_uid=1003
if ! grep -q "^$server:" /etc/passwd; then
  printf '%s:x:%s:%s:QA server:/home/%s:/bin/sh\n' "$server" "$server_uid" "$server_uid" "$server" >> /etc/passwd
fi
if ! grep -q "^$server:" /etc/group; then
  printf '%s:x:%s:\n' "$server" "$server_uid" >> /etc/group
fi
touch /etc/subuid /etc/subgid
chmod 0644 /etc/subuid /etc/subgid
mkdir -p "/home/$server"
chown -R "$server_uid:$server_uid" "/home/$server"
chmod 0755 "$payload" "$payload/bin"
chmod 0644 "$payload/fake-model.mjs"
chmod 0755 "$payload/bin/omo-webchat-supervisor" "$payload/bin/runtime-uid-api.test" "$payload/bin/runtime-uid-api-mutant.test"
chown "$server_uid:$server_uid" "$evidence"
chmod 1777 "$TMPDIR"
mkdir -p "$engine"
tar -xzf "$payload/engine.tar.gz" -C "$qa"

cat > "$qa/supervisor.json" <<EOF
{
  "socketPath": "$qa/supervisor.sock",
  "serverUser": "$server",
  "homesDir": "$qa/homes",
  "rootDir": "$qa/cases",
  "stateDir": "$qa/cases",
  "legacyAgentDir": "$qa/legacy-agent",
  "uidMin": 20001,
  "uidMax": 20032,
  "omoBinary": "$engine/bin/omo.js",
  "envPassthrough": []
}
EOF
mkdir -p "$qa/homes" "$qa/cases" "$qa/legacy-agent"
"$payload/bin/omo-webchat-supervisor" --config "$qa/supervisor.json" > "$evidence/supervisor.log" 2>&1 &
supervisor_pid=$!
cleanup() {
  result=$?
  trap - EXIT
  if kill -0 "$supervisor_pid" 2>/dev/null; then
    kill "$supervisor_pid"
    wait "$supervisor_pid" || true
  fi
  if [ -S "$qa/supervisor.sock" ]; then
    echo 'QA_SUPERVISOR_SOCKET_REMAINS'
    result=1
  fi
  for user in ${QA_ALICE_USERNAME:-} ${QA_BOB_USERNAME:-} ${QA_CHARLIE_USERNAME:-}; do
    if [ -n "$user" ] && grep -q "^$user:" /etc/passwd; then
      userdel -r "$user" || true
    fi
  done
  printf 'INTEGRATED_GUEST_EXIT=%s\n' "$result"
  exit "$result"
}
trap cleanup EXIT
tries=0
while [ ! -S "$qa/supervisor.sock" ]; do
  tries=$((tries + 1))
  [ "$tries" -lt 300 ] || { cat "$evidence/supervisor.log"; exit 1; }
  sleep 0.1
done

run_case() {
  case_id=$1
  uid_min=$2
  uid_max=$3
  test_binary=$4
  case_root="$qa/cases/$case_id"
  export QA_CASE=$case_id
  export QA_UID_MIN=$uid_min QA_UID_MAX=$uid_max QA_SERVER_UID=$server_uid
  export WORKSPACE_RUNTIME_QA_ROOT=$case_root
  export WORKSPACE_RUNTIME_QA_EVIDENCE=$evidence
  export WORKSPACE_RUNTIME_QA_HOMES="$qa/homes"
  export WORKSPACE_RUNTIME_SUPERVISOR_SOCKET="$qa/supervisor.sock"
  export WORKSPACE_RUNTIME_ENGINE_DIR=$engine
  export WORKSPACE_RUNTIME_FAKE_MODEL="$payload/fake-model.mjs"
  mkdir -p "$case_root" "$evidence"
  chown "$server_uid:$server_uid" "$case_root"
  (
    cd "$payload"
    su -m "$server" -s /bin/sh -c './bin/runtime-uid-api.test -test.run "^TestRuntimeUIDGuestPrepare$" -test.count=1 -test.v'
  ) > "$evidence/$case_id-prepare.log" 2>&1 || {
    cat "$evidence/$case_id-prepare.log"
    return 1
  }
  . "$evidence/actors.env"
  cp "$evidence/actors.env" "$evidence/$case_id-actors.env"
  cp "$evidence/actor-map.json" "$evidence/$case_id-actor-map.json"
  export QA_ALICE_USERNAME QA_BOB_USERNAME
  home_canary="$QA_ALICE_HOME/.omo/agent/sessions/webchat-private/home-canary.txt"
  mkdir -p "$(dirname "$home_canary")"
  printf 'private-home-canary\n' > "$home_canary"
  chown "$QA_ALICE_UID:$QA_ALICE_GID" "$(dirname "$home_canary")" "$home_canary"
  chmod 0700 "$(dirname "$home_canary")"
  chmod 0600 "$home_canary"
  export QA_ALICE_HOME_CANARY=$home_canary
  for project in shared legacy team; do
    canary="$case_root/projects/$project/.omo/webchat-runtime/qa-private-canary.txt"
    mkdir -p "$(dirname "$canary")"
    printf 'private-runtime-canary\n' > "$canary"
    chown "$QA_ALICE_UID:$QA_ALICE_GID" "$(dirname "$canary")" "$canary"
    chmod 0755 "$(dirname "$canary")"
    chmod 0644 "$canary"
    case "$project" in
      shared) QA_SHARED_PRIVATE_CANARY=$canary ;;
      legacy) QA_LEGACY_PRIVATE_CANARY=$canary ;;
      team) QA_TEAM_PRIVATE_CANARY=$canary ;;
    esac
  done
  export QA_SHARED_PRIVATE_CANARY QA_LEGACY_PRIVATE_CANARY QA_TEAM_PRIVATE_CANARY

  if [ "$test_binary" = mutant ]; then
    if (
      cd "$payload"
      su -m "$server" -s /bin/sh -c './bin/runtime-uid-api-mutant.test -test.run "^TestRuntimeUIDSharedLifecycleQA$" -test.count=1 -test.v'
    ) > "$evidence/$case_id-red.log" 2>&1; then
      echo 'private-path mutant unexpectedly passed'
      return 1
    fi
    if ! grep -F 'Bob read private runtime content through project files' "$evidence/$case_id-red.log" >/dev/null; then
      cat "$evidence/$case_id-red.log"
      echo 'private-path mutant failed for a reason other than the private canary'
      return 1
    fi
    cp "$evidence/runtime-uid-shared-wire.json" "$evidence/$case_id-api-wire.json"
    cat "$evidence/$case_id-red.log"
  else
    (
      cd "$payload"
      su -m "$server" -s /bin/sh -c './bin/runtime-uid-api.test -test.run "^TestRuntimeUIDSharedLifecycleQA$" -test.count=1 -test.v'
    ) > "$evidence/$case_id-green.log" 2>&1 || {
      cat "$evidence/$case_id-green.log"
      return 1
    }
    cp "$evidence/runtime-uid-shared-wire.json" "$evidence/$case_id-api-wire.json"
    cp "$evidence/runtime-uid-shared-lifecycle.json" "$evidence/$case_id-lifecycle.json"
    QA_CHARLIE_USERNAME=$(/usr/local/bin/node -e 'const fs=require("fs"); const x=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(x.actors.charlie.username)' "$evidence/runtime-uid-shared-lifecycle.json")
    QA_CHARLIE_UID=$(/usr/local/bin/node -e 'const fs=require("fs"); const x=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(String(x.actors.charlie.uid))' "$evidence/runtime-uid-shared-lifecycle.json")
    cat "$evidence/$case_id-green.log"
  fi
  for user in "$QA_ALICE_USERNAME" "$QA_BOB_USERNAME" "${QA_CHARLIE_USERNAME:-}"; do
    if [ -n "$user" ] && grep -q "^$user:" /etc/passwd; then
      userdel -r "$user"
    fi
    if [ -n "$user" ] && grep -q "^$user:" /etc/passwd; then
      echo "QA_ACCOUNT_REMAINS=$user"
      return 1
    fi
  done
  for uid in "$QA_ALICE_UID" "$QA_BOB_UID" "${QA_CHARLIE_UID:-}"; do
    [ -n "$uid" ] || continue
    for status in /proc/[0-9]*/status; do
      [ -r "$status" ] || continue
      if grep -Eq "^Uid:[[:space:]]+$uid([[:space:]]|$)" "$status"; then
        echo "QA_PROCESS_REMAINS=$uid"
        return 1
      fi
    done
  done
  echo "INTEGRATED_CASE_CLEANUP=$case_id:accounts=0,user_processes=0"
  QA_CHARLIE_USERNAME=
  QA_CHARLIE_UID=
}

if ! run_case red 20001 20015 mutant; then
  exit 1
fi
if ! run_case green 20016 20032 green; then
  exit 1
fi
printf 'INTEGRATED_PRIVATE_PATH_RED_GREEN=passed\n'
