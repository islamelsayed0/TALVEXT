# The one value the Talvext connect page asks for. It is not a secret.

output "role_arn" {
  description = "Paste into the role field on the Talvext connect page."
  value       = aws_iam_role.talvext.arn
}
