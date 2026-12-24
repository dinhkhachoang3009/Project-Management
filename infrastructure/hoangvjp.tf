# ⚠️ DEPRECATED — 2026-12-24 (round 3) — KHÔNG DÙNG FILE NÀY QUẢN LÝ DNS hoangvjp.qd.je.
#
# Lý do (verified qua publicsuffix.org/list, session 24-12):
#   Cloudflare TỪ CHỐI Add site "hoangvjp.qd.je" vì "qd.je" KHÔNG có trong Public
#   Suffix List → CF coi qd.je là root domain, hoangvjp.qd.je chỉ là subdomain
#   (subdomain zone = tính năng Enterprise). qzz.io CÓ trong PSL nên
#   taskmanager.qzz.io trước đây add Cloudflare được — qd.je thì không.
#   (PR #2854 submit qd.je vào PSL đã bị CLOSE, không merge.)
#
#   DNS cho hoangvjp.qd.je hiện được quản lý bằng **DigitalPlat DNS native**
#   (tính năng July 2026 Update của dash.domain.digitalplat.org — có record editor
#   riêng, 13 record types + Developer API). 2 A record đã tạo trực tiếp trên đó:
#     taskmanager.hoangvjp.qd.je      A   129.221.148.199   (TTL 300)
#     api.taskmanager.hoangvjp.qd.je  A   129.221.148.199   (TTL 300)
#   Verified qua @1.1.1.1 / @8.8.8.8 — DNS-only mặc định (không proxy) →
#   certbot HTTP-01 hoạt động.
#
# File này giữ lại dưới dạng GHI CHÚ lịch sử (chỉ comments — không còn resource/
# variable nào) để `terraform plan/apply` trong infrastructure/ không lỗi vì
# zone TODO. Terraform + Cloudflare VẪN quản lý zone taskmanager.qzz.io cũ
# (main.tf / variables.tf) — việc dọn dẹp zone cũ để phase sau.
#
# Phase sau: nếu muốn IaC cho DigitalPlat DNS → dùng DigitalPlat Developer API
# (không phải provider Terraform Cloudflare).
