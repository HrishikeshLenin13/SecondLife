export class BrokerError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
