#!/bin/sh
set -eu

real_gcloud="${OMO_WEBCHAT_GCLOUD_REAL:-/usr/bin/gcloud}"
credential_dir="${HOME:-}/.config/omo-webchat/tool-auth"
method_file="$credential_dir/gcloud.method"
project_file="$credential_dir/gcloud.project"
service_account_file="$credential_dir/gcloud.service-account.json"

if [ -n "${HOME:-}" ] &&
	[ -r "$method_file" ] &&
	[ -r "$project_file" ] &&
	[ -r "$service_account_file" ]; then
	managed_method="$(head -n 1 "$method_file")"
	managed_project="$(head -n 1 "$project_file")"
	if [ "$managed_method" = "service-account" ] && [ -n "$managed_project" ]; then
		unset CLOUDSDK_AUTH_ACCESS_TOKEN CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT
		CLOUDSDK_CONFIG="$HOME/.config/gcloud"
		CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE="$service_account_file"
		GOOGLE_APPLICATION_CREDENTIALS="$service_account_file"
		CLOUDSDK_CORE_PROJECT="$managed_project"
		GOOGLE_CLOUD_PROJECT="$managed_project"
		export CLOUDSDK_CONFIG CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE GOOGLE_APPLICATION_CREDENTIALS
		export CLOUDSDK_CORE_PROJECT GOOGLE_CLOUD_PROJECT
	fi
fi

exec "$real_gcloud" "$@"
