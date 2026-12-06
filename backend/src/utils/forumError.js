/** Client-facing error of the forum services; routes turn it into `{ error, code? }`. */
class ForumError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

module.exports = { ForumError };
