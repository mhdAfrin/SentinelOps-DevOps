variable "subscription_id" {
  type      = string
  sensitive = true
}

variable "location" {
  type    = string
  default = "eastus"
}

variable "project_name" {
  type    = string
  default = "sentinelops"
}

variable "admin_username" {
  type    = string
  default = "sentineladmin"
}

variable "ssh_public_key" {
  type      = string
  sensitive = true
}

variable "allowed_ssh_cidr" {
  type        = string
  description = "Your public IP in CIDR form, e.g. 203.0.113.10/32"
}
