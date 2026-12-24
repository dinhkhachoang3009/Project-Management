# Zone hoangvjp.qd.je — domain DigitalPlat ủy quyền NS → Cloudflare (quyết định 2026-12-24).
#
# TRẠNG THÁI & CÁCH DÙNG (anh tự chạy — máy Linux này KHÔNG có terraform + không có token):
# 1. Cloudflare dashboard → Add a site → "hoangvjp.qd.je" → plan Free.
# 2. Điền Zone ID CF cấp vào default của biến zone_id_hoangvjp bên dưới.
# 3. DigitalPlat panel → quản lý tên miền → nhập 2 NS names Cloudflare chỉ định
#    (DigitalPlat chỉ làm delegation — KHÔNG có record editor, đã verified qua docs chính thức).
# 4. Chạy: cd infrastructure && CLOUDFLARE_API_TOKEN=<token> terraform init && terraform plan && terraform apply
#    Records phải DNS-only (proxied=false) để certbot HTTP-01 thấy trực tiếp vm2.

variable "zone_id_hoangvjp" {
  description = "Cloudflare Zone ID cho hoangvjp.qd.je"
  type        = string
  default     = "TODO_FILL_ZONE_ID"
}

resource "cloudflare_dns_record" "tm_fe" {
  zone_id = var.zone_id_hoangvjp
  name    = "taskmanager.hoangvjp.qd.je"
  type    = "A"
  content = "129.221.148.199"
  ttl     = 300
  proxied = false # DNS-only — bắt buộc cho certbot HTTP-01
}

resource "cloudflare_dns_record" "tm_api" {
  zone_id = var.zone_id_hoangvjp
  name    = "api.taskmanager.hoangvjp.qd.je"
  type    = "A"
  content = "129.221.148.199"
  ttl     = 300
  proxied = false
}
