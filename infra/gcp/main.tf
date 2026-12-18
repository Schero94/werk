terraform {
  required_version = ">= 1.6.0"

  backend "gcs" {
    bucket = "loop-515720-tfstate"
    prefix = "gcp/n8n-loop"
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "google" {
  project               = var.project_id
  region                = var.region
  user_project_override = true
  billing_project       = var.project_id
}

locals {
  name = var.service_name

  labels = {
    app        = local.name
    managed_by = "terraform"
  }

  # Deterministic Cloud Run v2 URL (https://<service>-<project_number>.<region>.run.app)
  # so Google OAuth redirect URIs are known before the first deploy.
  default_public_url = var.project_number != "" ? "https://${local.name}-${var.project_number}.${var.region}.run.app" : ""
  public_url         = trimsuffix(var.public_url != "" ? var.public_url : local.default_public_url, "/")

  apis = [
    "run.googleapis.com",
    "sqladmin.googleapis.com",
    "storage.googleapis.com",
    "secretmanager.googleapis.com",
    "artifactregistry.googleapis.com",
    "billingbudgets.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "iam.googleapis.com",
  ]
}

resource "google_project_service" "enabled" {
  for_each           = toset(local.apis)
  service            = each.value
  disable_on_destroy = false
}

# Artifact Registry repository for the server container image.
resource "google_artifact_registry_repository" "server" {
  location      = var.region
  repository_id = local.name
  format        = "DOCKER"
  description   = "Container images for n8n Loop cloud host"
  labels        = local.labels

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 20
    }
  }

  depends_on = [google_project_service.enabled]
}

# Dedicated runtime service account for Cloud Run (least privilege).
resource "google_service_account" "server" {
  account_id   = "${local.name}-run"
  display_name = "n8n Loop Cloud Run runtime"

  depends_on = [google_project_service.enabled]
}

# GCS bucket for thread attachments, saved previews, code guides, and custom themes.
resource "google_storage_bucket" "blobs" {
  name                        = "${var.project_id}-${local.name}-blobs"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  labels                      = local.labels

  versioning {
    enabled = true
  }

  lifecycle_rule {
    condition {
      num_newer_versions = 3
    }
    action {
      type = "Delete"
    }
  }

  lifecycle_rule {
    condition {
      days_since_noncurrent_time = 30
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.enabled]
}

resource "google_storage_bucket_iam_member" "blobs_rw" {
  bucket = google_storage_bucket.blobs.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.server.email}"
}

# Cloud SQL (Postgres 17) instance + database + user.
resource "random_password" "db_password" {
  length  = 32
  special = false
}

resource "google_sql_database_instance" "postgres" {
  name                = "${local.name}-pg"
  database_version    = "POSTGRES_17"
  region              = var.region
  deletion_protection = var.deletion_protection

  settings {
    edition           = "ENTERPRISE"
    tier              = var.db_tier
    availability_type = "ZONAL"
    disk_type         = "PD_SSD"
    disk_size         = 20
    disk_autoresize   = true
    user_labels       = local.labels

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
      start_time                     = "03:00"
      transaction_log_retention_days = 7

      backup_retention_settings {
        retained_backups = 14
      }
    }

    ip_configuration {
      ipv4_enabled = true
    }
  }

  depends_on = [google_project_service.enabled]
}

resource "google_sql_database" "loop" {
  name     = "loop"
  instance = google_sql_database_instance.postgres.name
}

resource "google_sql_user" "loop" {
  name     = "loop"
  instance = google_sql_database_instance.postgres.name
  password = random_password.db_password.result
}

resource "google_project_iam_member" "cloudsql_client" {
  project = var.project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.server.email}"
}

# Secret Manager: server encryption key (generated once), DB URL, and Google OAuth credentials.
# OAuth secrets are created as empty shells here; add versions out-of-band with `gcloud secrets versions add`
# so client credentials never enter Terraform state or git.
resource "random_bytes" "secret_key" {
  length = 32
}

resource "google_secret_manager_secret" "secret_key" {
  secret_id = "${local.name}-secret-key"
  labels    = local.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_version" "secret_key" {
  secret      = google_secret_manager_secret.secret_key.id
  secret_data = random_bytes.secret_key.base64
}

resource "google_secret_manager_secret" "database_url" {
  secret_id = "${local.name}-database-url"
  labels    = local.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_version" "database_url" {
  secret      = google_secret_manager_secret.database_url.id
  secret_data = "postgres://loop:${random_password.db_password.result}@/loop?host=/cloudsql/${google_sql_database_instance.postgres.connection_name}"
}

resource "google_secret_manager_secret" "google_client_id" {
  secret_id = "${local.name}-google-client-id"
  labels    = local.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret" "google_client_secret" {
  secret_id = "${local.name}-google-client-secret"
  labels    = local.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret" "mcp_oauth_clients" {
  secret_id = "${local.name}-mcp-oauth-clients"
  labels    = local.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_iam_member" "secret_key_access" {
  secret_id = google_secret_manager_secret.secret_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.server.email}"
}

resource "google_secret_manager_secret_iam_member" "database_url_access" {
  secret_id = google_secret_manager_secret.database_url.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.server.email}"
}

resource "google_secret_manager_secret_iam_member" "google_client_id_access" {
  secret_id = google_secret_manager_secret.google_client_id.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.server.email}"
}

resource "google_secret_manager_secret_iam_member" "google_client_secret_access" {
  secret_id = google_secret_manager_secret.google_client_secret.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.server.email}"
}

resource "google_secret_manager_secret_iam_member" "mcp_oauth_clients_access" {
  secret_id = google_secret_manager_secret.mcp_oauth_clients.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.server.email}"
}

# Cloud Run v2 service (single instance for internal beta until Stage 5b LISTEN/NOTIFY).
# Gated on deploy_server so Phase 1 can provision Artifact Registry, Cloud SQL, GCS, and Secret Manager shells
# before the first container image and OAuth secret versions exist.
resource "google_cloud_run_v2_service" "server" {
  count               = var.deploy_server ? 1 : 0
  name                = local.name
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = var.deletion_protection
  labels              = local.labels

  template {
    service_account = google_service_account.server.email
    timeout         = "3600s"
    labels          = local.labels

    scaling {
      min_instance_count = var.min_instances
      max_instance_count = var.max_instances
    }

    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [google_sql_database_instance.postgres.connection_name]
      }
    }

    containers {
      image = var.container_image

      ports {
        container_port = 4317
      }

      resources {
        limits = {
          cpu    = var.cpu
          memory = var.memory
        }
        cpu_idle = false
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }

      env {
        name  = "N8N_LOOP_HOST"
        value = "0.0.0.0"
      }
      env {
        name  = "N8N_LOOP_DATA_DIR"
        value = "/tmp/n8n-loop-data"
      }
      env {
        name  = "N8N_LOOP_GCS_BUCKET"
        value = google_storage_bucket.blobs.name
      }
      env {
        name  = "N8N_LOOP_SANDBOX"
        value = "daytona"
      }
      env {
        name  = "N8N_LOOP_PUBLIC_URL"
        value = local.public_url
      }
      env {
        name  = "N8N_LOOP_ALLOWED_DOMAINS"
        value = var.allowed_domains
      }
      env {
        name  = "N8N_LOOP_ALLOWED_EMAILS"
        value = var.allowed_emails
      }

      dynamic "env" {
        for_each = var.devhub_url != "" && var.devhub_client_id != "" ? {
          N8N_LOOP_DEVHUB_URL       = var.devhub_url
          N8N_LOOP_DEVHUB_CLIENT_ID = var.devhub_client_id
        } : {}
        content {
          name  = env.key
          value = env.value
        }
      }

      env {
        name = "N8N_LOOP_SECRET_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.secret_key.secret_id
            version = "latest"
          }
        }
      }

      env {
        name = "N8N_LOOP_DATABASE_URL"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.database_url.secret_id
            version = "latest"
          }
        }
      }

      env {
        name = "GOOGLE_CLIENT_ID"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.google_client_id.secret_id
            version = "latest"
          }
        }
      }

      env {
        name = "GOOGLE_CLIENT_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.google_client_secret.secret_id
            version = "latest"
          }
        }
      }

      env {
        name = "MCP_OAUTH_CLIENTS"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.mcp_oauth_clients.secret_id
            version = "latest"
          }
        }
      }

      startup_probe {
        http_get {
          path = "/healthz"
          port = 4317
        }
        initial_delay_seconds = 5
        period_seconds        = 5
        failure_threshold     = 12
      }

      liveness_probe {
        http_get {
          path = "/healthz"
          port = 4317
        }
        period_seconds    = 30
        failure_threshold = 3
      }
    }
  }

  # Allow `pnpm release:cloud` to roll out new container images via `gcloud run deploy`
  # without Terraform reverting the image or release annotations on the next infra apply.
  lifecycle {
    ignore_changes = [
      template[0].containers[0].image,
      template[0].annotations,
      scaling,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_secret_manager_secret_iam_member.secret_key_access,
    google_secret_manager_secret_iam_member.database_url_access,
    google_secret_manager_secret_iam_member.google_client_id_access,
    google_secret_manager_secret_iam_member.google_client_secret_access,
    google_secret_manager_secret_iam_member.mcp_oauth_clients_access,
    google_project_iam_member.cloudsql_client,
    google_storage_bucket_iam_member.blobs_rw,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "public" {
  count    = var.deploy_server && var.allow_unauthenticated ? 1 : 0
  location = google_cloud_run_v2_service.server[0].location
  name     = google_cloud_run_v2_service.server[0].name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# Optional monthly budget alert (recommended before inviting users).
resource "google_billing_budget" "monthly" {
  count           = var.billing_account_id != "" ? 1 : 0
  billing_account = var.billing_account_id
  display_name    = "${local.name}-monthly-budget"

  budget_filter {
    projects = ["projects/${var.project_number != "" ? var.project_number : var.project_id}"]
  }

  amount {
    specified_amount {
      currency_code = "USD"
      units         = tostring(var.monthly_budget_usd)
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }
  threshold_rules {
    threshold_percent = 0.9
  }
  threshold_rules {
    threshold_percent = 1.0
  }

  depends_on = [google_project_service.enabled]
}
