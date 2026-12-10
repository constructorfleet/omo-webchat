#!/bin/sh
set -eu

real_aws="${OMO_WEBCHAT_AWS_REAL:-/usr/local/libexec/aws}"
credential_dir="${HOME:-}/.config/omo-webchat/tool-auth"
method_file="$credential_dir/aws.method"
profile_file="$credential_dir/aws.profile"
credentials_file="$credential_dir/aws.credentials"
config_file="$credential_dir/aws.config"
roles_certificate_file="$credential_dir/aws.roles-certificate.pem"
roles_key_file="$credential_dir/aws.roles-private-key.pem"
sso_file="$credential_dir/aws.sso.json"

if [ -n "${HOME:-}" ] &&
	[ -r "$method_file" ] &&
	[ -r "$profile_file" ] &&
	[ -r "$config_file" ]; then
	managed_method="$(head -n 1 "$method_file")"
	managed_profile="$(head -n 1 "$profile_file")"
	managed_ready=false
	case "$managed_method" in
		api-credentials)
			[ -r "$credentials_file" ] && managed_ready=true
			;;
		sso)
			[ -r "$sso_file" ] && managed_ready=true
			;;
		roles-anywhere)
			[ -r "$roles_certificate_file" ] &&
				[ -r "$roles_key_file" ] &&
				managed_ready=true
			;;
	esac
	if [ "$managed_ready" = true ] && [ -n "$managed_profile" ]; then
		unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
		unset AWS_DEFAULT_PROFILE AWS_WEB_IDENTITY_TOKEN_FILE AWS_ROLE_ARN AWS_ROLE_SESSION_NAME
		unset AWS_CONTAINER_CREDENTIALS_RELATIVE_URI AWS_CONTAINER_CREDENTIALS_FULL_URI
		unset AWS_CONTAINER_AUTHORIZATION_TOKEN AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE
		AWS_CONFIG_FILE="$config_file"
		AWS_PROFILE="$managed_profile"
		export AWS_CONFIG_FILE AWS_PROFILE AWS_SHARED_CREDENTIALS_FILE
		if [ "$managed_method" = "api-credentials" ]; then
			AWS_SHARED_CREDENTIALS_FILE="$credentials_file"
		else
			AWS_SHARED_CREDENTIALS_FILE=/dev/null
		fi
	fi
fi

exec "$real_aws" "$@"
