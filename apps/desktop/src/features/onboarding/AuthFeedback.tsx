import { ErrorText } from "../../components/ErrorText";
import { Icon } from "../../components/Icon";

/** The status line and the error that sit above an auth form's submit button. */
export function AuthFeedback({ message, error }: { message: string | null; error: string | null }) {
  return (
    <>
      {message && (
        <p className="auth-status" role="status">
          <Icon name="checkCircle" />
          {message}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </>
  );
}
