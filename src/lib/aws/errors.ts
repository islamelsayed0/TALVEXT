/**
 * A refusal from AWS. Built from the HTTP status ALONE, the cost-client.ts
 * rule: the response body is never read into an error, a log or a message.
 * An STS error body can quote the request, and the request carries the
 * identity token.
 */
export class AwsApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'AwsApiError'
    this.status = status
  }
}
