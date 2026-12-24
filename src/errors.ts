/** An error with a message that is safe and useful to show in the dashboard. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}
