#!/bin/sh
set -eu

real_glab="${OMO_WEBCHAT_GLAB_REAL:-/usr/local/libexec/glab}"
credential_dir="${HOME:-}/.config/omo-webchat/tool-auth"
host_file="$credential_dir/glab.host"
token_file="$credential_dir/glab.token"

if [ -n "${HOME:-}" ] && [ -r "$host_file" ] && [ -r "$token_file" ]; then
	managed_host="$(head -n 1 "$host_file")"
	managed_token="$(head -n 1 "$token_file")"
	if [ -n "$managed_host" ] && [ -n "$managed_token" ]; then
		GITLAB_HOST="$managed_host"
		GITLAB_TOKEN="$managed_token"
		GLAB_CHECK_UPDATE=false
		export GITLAB_HOST GITLAB_TOKEN GLAB_CHECK_UPDATE
	fi
fi

exec "$real_glab" "$@"
