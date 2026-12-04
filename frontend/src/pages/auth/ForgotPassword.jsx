
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Form, Button, Alert, Spinner } from 'react-bootstrap';
import { toast } from 'react-toastify';
import client from '../../api/client';

const ForgotPassword = () => {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setError('Please enter your email address.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(normalizedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (loading) return;

    setLoading(true);

    try {
      await client.post('/auth/forgot-password', {
        email: normalizedEmail,
      });

      toast.success('If your email is registered, a verification code has been sent.');

      toast.info("Check your Gmail inbox and spam folder.", {
        autoClose: 5000,
      });

      navigate('/reset-password', {
        state: {
          email: normalizedEmail,
        },
      });
    } catch (err) {
      console.error(
        'Forgot password error:',
        err.response?.data || err.message
      );

      setError(
        err.response?.data?.message ||
        'Unable to process your request. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <h5 className="text-center mb-1 fw-semibold">
        Forgot Password
      </h5>

      <p className="text-muted text-center small mb-4">
        Enter your email to receive a 6-digit verification code.
      </p>

      {error && (
        <Alert variant="danger" className="py-2 small">
          {error}
        </Alert>
      )}

      <Form onSubmit={handleSubmit} noValidate>
        <Form.Group className="mb-3">
          <Form.Label className="small fw-semibold text-secondary">
            Email Address
          </Form.Label>

          <Form.Control
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError('');
            }}
            autoFocus
            disabled={loading}
            required
          />

          <Form.Text className="text-muted" style={{ fontSize: '0.72rem' }}>
            A verification code will be sent if this email is registered.
          </Form.Text>
        </Form.Group>

        <Button
          type="submit"
          variant="success"
          className="w-100 mb-3"
          disabled={loading}
        >
          {loading ? (
            <>
              <Spinner
                as="span"
                animation="border"
                size="sm"
                className="me-2"
              />
              Sending code...
            </>
          ) : (
            'Send Verification Code'
          )}
        </Button>
      </Form>

      <div className="text-center mt-2">
        <small className="text-muted">
          Remember your password?{' '}
          <Link
            to="/login"
            className="text-success fw-semibold text-decoration-none"
          >
            Sign In
          </Link>
        </small>
      </div>
    </>
  );
};

export default ForgotPassword;
