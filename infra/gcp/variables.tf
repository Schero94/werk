variable "project_id" {
  type        = string
  default     = "loop-515720"
  description = "GCP project ID."
}

variable "project_number" {
  type        = string
  default     = "804240560056"
  description = "GCP project number (used to derive the deterministic Cloud Run URL when public_url is empty)."
}

variable "region" {
  type        = string
  default     = "europe-west1"
  description = "GCP region for Cloud Run, Cloud SQL, GCS, and Artifact Registry."
}

variable "service_name" {
  type        = string
  default     = "n8n-loop"
  description = "Base name for GCP resources."
}

variable "deploy_server" {
  type        = bool
  default     = false
  description = "Create the Cloud Run service. Leave false on initial bootstrap until the server image and OAuth secret versions exist."
}

variable "container_image" {
  type        = string
  default     = ""
  description = "Full Artifact Registry image URI (e.g. europe-west1-docker.pkg.dev/loop-515720/n8n-loop/server@sha256:...)."

  validation {
    condition     = !var.deploy_server || var.container_image != ""
    error_message = "container_image must be set when deploy_server is true."
  }
}

variable "public_url" {
  type        = string
  default     = ""
  description = "Optional custom HTTPS URL. Defaults to https://<service_name>-<project_number>.<region>.run.app."

  validation {
    condition     = !var.deploy_server || var.public_url != "" || var.project_number != ""
    error_message = "Set public_url or project_number when deploy_server is true."
  }
}

variable "allowed_domains" {
  type        = string
  default     = "n8n.io"
  description = "Comma-separated email domains allowed to sign in (e.g. n8n.io)."
}

variable "allowed_emails" {
  type        = string
  default     = ""
  description = "Optional comma-separated exact email addresses allowed to sign in."
}

variable "devhub_url" {
  type        = string
  default     = ""
  description = "Optional DevHub base URL (e.g. https://devhub.services.n8n.cloud) to use DevHub OAuth 2.1 for sign-in."
}

variable "devhub_client_id" {
  type        = string
  default     = ""
  description = "Public PKCE OAuth 2.1 client ID registered on DevHub for n8n Loop Cloud (required when devhub_url is set)."

  validation {
    condition     = (var.devhub_url == "") == (var.devhub_client_id == "")
    error_message = "Set both devhub_url and devhub_client_id together, or leave both empty."
  }
}

variable "db_tier" {
  type        = string
  default     = "db-custom-2-7680"
  description = "Cloud SQL machine tier (db-custom-1-3840 dedicated 1 vCPU / 3.75 GB RAM; db-custom-2-7680 dedicated 2 vCPU / 7.5 GB RAM)."
}

variable "cpu" {
  type        = string
  default     = "2"
  description = "Cloud Run vCPU limit."
}

variable "memory" {
  type        = string
  default     = "2Gi"
  description = "Cloud Run memory limit."
}

variable "min_instances" {
  type        = number
  default     = 1
  description = "Minimum Cloud Run instances (1 keeps the host warm and avoids cold-start SSE drops)."

  validation {
    condition     = var.min_instances >= 0 && var.min_instances <= var.max_instances
    error_message = "min_instances must be between 0 and max_instances."
  }
}

variable "max_instances" {
  type        = number
  default     = 1
  description = "Maximum Cloud Run instances (keep at 1 until Stage 5b LISTEN/NOTIFY is added)."

  validation {
    condition     = var.max_instances >= 1
    error_message = "max_instances must be at least 1."
  }
}

variable "allow_unauthenticated" {
  type        = bool
  default     = true
  description = "Allow public HTTPS traffic to Cloud Run (n8n Loop handles Google OAuth itself)."
}

variable "deletion_protection" {
  type        = bool
  default     = true
  description = "Protect Cloud SQL and Cloud Run from accidental Terraform destroy."
}

variable "billing_account_id" {
  type        = string
  default     = ""
  description = "Optional GCP billing account ID to attach a monthly budget alert."
}

variable "monthly_budget_usd" {
  type        = number
  default     = 100
  description = "Monthly budget alert threshold in USD."
}
