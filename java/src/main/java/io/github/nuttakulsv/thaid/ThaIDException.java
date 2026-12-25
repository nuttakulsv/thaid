package io.github.nuttakulsv.thaid;

public class ThaIDException extends RuntimeException {
    public enum Code {
        /** The user pressed cancel, or ThaID refused the request. */
        DENIED,
        /** The callback does not belong to this login. */
        STATE,
        /** The ID token failed verification. */
        TOKEN,
        /** ThaID answered with an error, or did not answer. */
        HTTP
    }

    private final Code code;

    ThaIDException(Code code, String message, Throwable cause) {
        super(message, cause);
        this.code = code;
    }

    ThaIDException(Code code, String message) {
        this(code, message, null);
    }

    public Code code() {
        return code;
    }
}
