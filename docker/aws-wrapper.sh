#!/bin/sh
set -eu

real_aws="${OMO_WEBCHAT_AWS_REAL:-/usr/local/libexec/aws}"
credential_dir="${HOME:-}/.config/omo-webchat/tool-auth"
method_file="$credential_dir/aws.method"
profile_file="$credential_dir/aws.profile"
credentials_file="$credential_dir/aws.credentials"
config_file="$credential_dir/aws.config"
sso_file="$credential_dir/aws.sso.json"

if [ -n "${HOME:-}" ] &&
	[ -r "$method_file" ] &&
	[ -r "$profile_file" ] &&
	[ -r "$config_file" ]; then
	managed_method="$(head -n 1 "$method_file")"
	managed_profile="$(head -n 1 "$profile_file")"
	if [ -n "$managed_profile" ]; then
		unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
		AWS_CONFIG_FILE="$config_file"
		AWS_PROFILE="$managed_profile"
		export AWS_CONFIG_FILE AWS_PROFILE
		case "$managed_method" in
			api-credentials)
				if [ -r "$credentials_file" ]; then
					AWS_SHARED_CREDENTIALS_FILE="$credentials_file"
					export AWS_SHARED_CREDENTIALS_FILE
				fi
				;;
			sso)
				if [ -r "$sso_file" ]; then
					unset AWS_SHARED_CREDENTIALS_FILE
				fi
				;;
		esac
	fi
fi

exec "$real_aws" "$@"
