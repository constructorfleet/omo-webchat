#!/bin/sh
set -eu

real_gh="${OMO_WEBCHAT_GH_REAL:-/usr/local/libexec/gh}"
credential_file="${HOME:-}/.config/omo-webchat/tool-auth/github.token"

if [ -n "${HOME:-}" ] && [ -r "$credential_file" ]; then
	managed_token="$(head -n 1 "$credential_file")"
	if [ -n "$managed_token" ]; then
		GH_TOKEN="$managed_token"
		GH_PATH="/usr/local/bin/gh"
		GH_PROMPT_DISABLED=1
		export GH_TOKEN GH_PATH GH_PROMPT_DISABLED
	fi
fi

exec "$real_gh" "$@"
