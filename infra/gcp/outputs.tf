output "service_url" {
  value       = var.deploy_server ? google_cloud_run_v2_service.server[0].uri : local.public_url
  description = "Cloud Run HTTPS URL (or predicted deterministic URL before first deploy)."
}

output "public_url" {
  value       = local.public_url
  description = "Configured N8N_LOOP_PUBLIC_URL."
}

output "artifact_registry_repo" {
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.server.repository_id}"
  description = "Docker push prefix for server images."
}

output "blobs_bucket" {
  value       = google_storage_bucket.blobs.name
  description = "GCS bucket storing account blobs (attachments, previews, code guides, themes)."
}

output "cloud_sql_connection_name" {
  value       = google_sql_database_instance.postgres.connection_name
  description = "Cloud SQL Unix socket connection name."
}

output "google_oauth_redirect_uri" {
  value       = local.public_url != "" ? "${local.public_url}/auth/google/callback" : ""
  description = "Authorized redirect URI to register in Google OAuth client settings."
}

output "devhub_oauth_redirect_uri" {
  value       = local.public_url != "" ? "${local.public_url}/auth/devhub/callback" : ""
  description = "Authorized redirect URI to register with DevHub POST /api/oauth/register."
}

output "google_oauth_secret_ids" {
  value = {
    client_id     = google_secret_manager_secret.google_client_id.secret_id
    client_secret = google_secret_manager_secret.google_client_secret.secret_id
  }
  description = "Secret Manager secret IDs to populate out-of-band before setting deploy_server = true."
}
