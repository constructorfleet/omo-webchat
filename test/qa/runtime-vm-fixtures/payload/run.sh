#!/bin/sh
set -eu
[ "$(id -u)" = 0 ]
[ "$(su alice -s /bin/sh -c 'id -u')" = "$QA_ALICE" ]
[ "$(su bob -s /bin/sh -c 'id -u')" = "$QA_BOB" ]
# These bytes must survive both source deployment and artifact export.
cp ./canary "$QA_ARTIFACTS/payload-canary"
printf 'payload-executed\n' > "$QA_ARTIFACTS/payload-result"
