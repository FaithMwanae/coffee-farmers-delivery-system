
import { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  Form,
  Button,
  Alert,
  Spinner,
  InputGroup,
} from 'react-bootstrap';

import client from '../../api/client';
import { toast } from 'react-toastify';
import { validateStrongPassword } from '../../utils/passwordValidator';
import PasswordStrengthMeter from '../../components/forms/PasswordStrengthMeter';

const RESET_CODE_DURATION = 600;

const ResetPassword = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const [email, setEmail] = useState(
    location.state?.email || ''
  );

  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);

  const [error, setError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(
    RESET_CODE_DURATION
  );

  // Countdown timer
  useEffect(() => {
    if (secondsLeft <= 0) return undefined;

    const timer = setInterval(() => {
      setSecondsLeft((previous) =>
        Math.max(0, previous - 1)
      );
    }, 1000);

    return () => clearInterval(timer);
  }, [secondsLeft]);

  const formatTime = (seconds) => {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;

    return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
  };

  // ============================================
  // RESEND VERIFICATION CODE
  // ============================================
  const handleResend = async () => {
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      toast.error('Please enter your email address.');
      return;
    }

    if (resending || loading) return;

    setResending(true);
    setError('');

    try {
      await client.post('/auth/resend-reset-code', {
        email: normalizedEmail,
      });

      toast.success(
        'If your email is registered, a new verification code has been sent.'
      );

      toast.info('Check your Gmail inbox and spam folder.', {
        autoClose: 5000,
      });

      // Reset the code and expiry countdown
      setCode('');
      setSecondsLeft(RESET_CODE_DURATION);

    } catch (err) {
      console.error(
        'Resend verification code error:',
        err.response?.data || err.message
      );

      toast.error(
        err.response?.data?.message ||
        'Unable to resend the code. Please try again.'
      );
    } finally {
      setResending(false);
    }
  };

  // ============================================
  // RESET PASSWORD
  // ============================================
  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedCode = code.trim();

    if (
      !normalizedEmail ||
      !normalizedCode ||
      !password ||
      !confirmPassword
    ) {
      setError('Please fill in all fields.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(normalizedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (!/^\d{6}$/.test(normalizedCode)) {
      setError('Verification code must contain exactly 6 digits.');
      return;
    }

    if (secondsLeft <= 0) {
      setError('Your verification code has expired. Please request a new one.');
      return;
    }

    const passwordCheck = validateStrongPassword(password);

    if (!passwordCheck.isValid) {
      setError(passwordCheck.errors.join(' • '));
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (loading || resending) return;

    setLoading(true);

    try {
      await client.post('/auth/reset-password', {
        email: normalizedEmail,
        code: normalizedCode,
        password,
        confirmPassword,
      });

      toast.success(
        'Password reset successful! Please sign in.'
      );

      navigate('/login', { replace: true });

    } catch (err) {
      console.error(
        'Password reset error:',
        err.response?.data || err.message
      );

      setError(
        err.response?.data?.message ||
        'Failed to reset password. Check your verification code and try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <h5 className="text-center mb-1 fw-semibold">
        Reset Password
      </h5>

      <p className="text-muted text-center small mb-4">
        Enter the 6-digit code sent to your email and choose a new password.
      </p>

      {error && (
        <Alert variant="danger" className="py-2 small">
          {error}
        </Alert>
      )}

      <Form onSubmit={handleSubmit} noValidate>

        {/* EMAIL */}
        <Form.Group className="mb-3">
          <Form.Label className="small fw-semibold text-secondary">
            Email Address
          </Form.Label>

          <Form.Control
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={loading || resending}
            required
          />
        </Form.Group>

        {/* VERIFICATION CODE */}
        <Form.Group className="mb-3">

          <div className="d-flex justify-content-between align-items-center mb-1">

            <Form.Label className="small fw-semibold text-secondary mb-0">
              Verification Code
            </Form.Label>

            <small
              className={
                secondsLeft < 60
                  ? 'text-danger'
                  : 'text-muted'
              }
              style={{ fontSize: '0.72rem' }}
            >
              <i className="bi bi-clock me-1"></i>

              {secondsLeft > 0
                ? `Expires in ${formatTime(secondsLeft)}`
                : 'Code expired'}
            </small>

          </div>

          <Form.Control
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            value={code}
            onChange={(e) => {
              setCode(
                e.target.value.replace(/\D/g, '').slice(0, 6)
              );
            }}
            disabled={loading || resending}
            style={{
              fontSize: '1.4rem',
              letterSpacing: '8px',
              textAlign: 'center',
              fontFamily: 'Courier New, monospace',
              fontWeight: 'bold',
            }}
          />

          <Form.Text className="text-muted">
            Enter the 6-digit code sent to your email.
          </Form.Text>

        </Form.Group>

        {/* NEW PASSWORD */}
        <Form.Group className="mb-3">

          <Form.Label className="small fw-semibold text-secondary">
            New Password
          </Form.Label>

          <InputGroup>

            <Form.Control
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Enter new password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={loading}
              required
            />

            <Button
              variant="outline-secondary"
              type="button"
              onClick={() => setShowPassword((previous) => !previous)}
              tabIndex={-1}
              style={{ fontSize: '0.75rem' }}
            >
              {showPassword ? 'HIDE' : 'SHOW'}
            </Button>

          </InputGroup>

          <PasswordStrengthMeter password={password} />

        </Form.Group>

        {/* CONFIRM PASSWORD */}
        <Form.Group className="mb-3">

          <Form.Label className="small fw-semibold text-secondary">
            Confirm Password
          </Form.Label>

          <Form.Control
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Re-enter new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={loading}
            required
          />

          {confirmPassword && password &&
            confirmPassword !== password && (
              <Form.Text className="text-danger">
                Passwords do not match.
              </Form.Text>
            )}

          {confirmPassword && password &&
            confirmPassword === password && (
              <Form.Text className="text-success">
                ✓ Passwords match.
              </Form.Text>
            )}

        </Form.Group>

        {/* RESET BUTTON */}
        <Button
          type="submit"
          variant="success"
          className="w-100 mb-3"
          disabled={loading || resending}
        >
          {loading ? (
            <>
              <Spinner
                as="span"
                animation="border"
                size="sm"
                className="me-2"
              />
              Resetting Password...
            </>
          ) : (
            'Reset Password'
          )}
        </Button>

      </Form>

      {/* RESEND CODE */}
      <div className="text-center mt-2">

        <small className="text-muted">
          Didn't receive a code?{' '}
        </small>

        <Button
          type="button"
          variant="link"
          className="p-0 text-success fw-semibold text-decoration-none align-baseline"
          style={{ fontSize: 'inherit' }}
          onClick={handleResend}
          disabled={resending || loading}
        >
          {resending ? (
            <>
              <Spinner
                as="span"
                animation="border"
                size="sm"
                className="me-1"
              />
              Sending...
            </>
          ) : (
            'Resend Code'
          )}
        </Button>

      </div>

      <div className="text-center mt-3">

        <small className="text-muted">
          <Link
            to="/login"
            className="text-muted text-decoration-none"
          >
            ← Back to Sign In
          </Link>
        </small>

      </div>
    </>
  );
};

export default ResetPassword;
