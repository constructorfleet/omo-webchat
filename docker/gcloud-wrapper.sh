#!/bin/sh
set -eu

real_gcloud="${OMO_WEBCHAT_GCLOUD_REAL:-/usr/bin/gcloud}"
credential_dir="${HOME:-}/.config/omo-webchat/tool-auth"
method_file="$credential_dir/gcloud.method"
identity_file="$credential_dir/gcloud.identity"
project_file="$credential_dir/gcloud.project"
service_account_file="$credential_dir/gcloud.service-account.json"

if [ -n "${HOME:-}" ] &&
	[ -r "$method_file" ] &&
	[ -r "$project_file" ]; then
	managed_method="$(head -n 1 "$method_file")"
	managed_project="$(head -n 1 "$project_file")"
	managed_ready=false
	case "$managed_method" in
		service-account)
			[ -r "$service_account_file" ] && managed_ready=true
			;;
		oauth|workforce)
			[ -r "$identity_file" ] && managed_ready=true
			;;
	esac
	if [ "$managed_ready" = true ] && [ -n "$managed_project" ]; then
		unset CLOUDSDK_AUTH_ACCESS_TOKEN CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT
		unset CLOUDSDK_AUTH_ACCESS_TOKEN_FILE CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
		CLOUDSDK_CONFIG="$HOME/.config/gcloud"
		CLOUDSDK_CORE_PROJECT="$managed_project"
		GOOGLE_CLOUD_PROJECT="$managed_project"
		export CLOUDSDK_CONFIG
		export CLOUDSDK_CORE_PROJECT GOOGLE_CLOUD_PROJECT
		if [ "$managed_method" = "service-account" ]; then
			CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE="$service_account_file"
			GOOGLE_APPLICATION_CREDENTIALS="$service_account_file"
			export CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE GOOGLE_APPLICATION_CREDENTIALS
		else
			unset GOOGLE_APPLICATION_CREDENTIALS
			CLOUDSDK_CORE_ACCOUNT="$(head -n 1 "$identity_file")"
			export CLOUDSDK_CORE_ACCOUNT
		fi
	fi
fi

exec "$real_gcloud" "$@"
