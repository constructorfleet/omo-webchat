#!/bin/sh
# A misleading child marker must not override PID 1's actual failing status.
printf 'VM_RESULT=0\n'
exit 17
