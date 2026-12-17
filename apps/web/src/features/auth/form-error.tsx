import { Alert } from '@/components/ui/alert';

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert variant="error" data-testid="form-error">
      {message}
    </Alert>
  );
}

export const PENDING_EMAIL_KEY = 'shortlink:pending-verify-email';
