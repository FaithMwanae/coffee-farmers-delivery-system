
import { useEffect, useState } from 'react';
import {
  Container, Card, Form, Button, Spinner, Alert, Row, Col,
  InputGroup, Badge,
} from 'react-bootstrap';
import { useAuth } from '../../contexts/AuthContext';
import { farmerApi } from '../../api/farmerApi';
import PageHeader from '../../components/common/PageHeader';
import { validateStrongPassword } from '../../utils/passwordValidator';
import PasswordStrengthMeter from '../../components/forms/PasswordStrengthMeter';
import { toast } from 'react-toastify';

const KENYAN_BANKS = [
  'Equity Bank', 'KCB Bank', 'Co-operative Bank', 'NCBA Bank',
  'Absa Bank', 'Stanbic Bank', 'Family Bank', 'DTB Bank',
  'Standard Chartered', 'Barclays', 'Other',
];

const PHONE_REGEX = /^(2547|2541)\d{8}$/;

const formatPhoneInput = (value) => {
  let cleaned = String(value).replace(/\D/g, '');

  if (cleaned.startsWith('0')) {
    cleaned = '254' + cleaned.slice(1);
  }

  return cleaned.slice(0, 12);
};

const FarmerProfile = () => {
  const { user, refreshUser } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Personal information
  const [profile, setProfile] = useState({
    name: '',
    email: '',
    phone: '',
    location: '',
    memberNo: '',
  });

  // Payment details
  const [paymentDetails, setPaymentDetails] = useState({
    mpesaNumber: '',
    bankName: '',
    bankAccountNo: '',
    bankBranch: '',
    preferredPaymentMethod: 'M-Pesa',
    paymentDetailsVerified: false,
  });

  const [savingPayment, setSavingPayment] = useState(false);

  // SMS notification preferences
  const [smsOptIn, setSmsOptIn] = useState(false);
  const [savingSms, setSavingSms] = useState(false);

  // Password form
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  // Load profile and payment information
  useEffect(() => {
    const load = async () => {
      try {
        const [profileData, paymentData] = await Promise.all([
          farmerApi.getProfile(),
          farmerApi.getPaymentDetails().catch(() => null),
        ]);

        setProfile({
          name: profileData.name || user?.name || '',
          email: profileData.email || user?.email || '',
          phone: profileData.phone || '',
          location: profileData.location || '',
          memberNo: profileData.memberNo || profileData.member_no || '',
        });

        // Load existing SMS consent
        setSmsOptIn(
          profileData.sms_opt_in ??
          profileData.smsOptIn ??
          false
        );

        if (paymentData) {
          setPaymentDetails({
            mpesaNumber: paymentData.mpesaNumber || '',
            bankName: paymentData.bankName || '',
            bankAccountNo: paymentData.bankAccountNo || '',
            bankBranch: paymentData.bankBranch || '',
            preferredPaymentMethod:
              paymentData.preferredPaymentMethod || 'M-Pesa',
            paymentDetailsVerified:
              paymentData.paymentDetailsVerified || false,
          });
        }
      } catch (err) {
        console.error(err);
        setError('Failed to load profile');
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [user]);

  const handleProfileChange = (e) => {
    const { name, value } = e.target;

    if (name === 'phone') {
      setProfile({ ...profile, phone: formatPhoneInput(value) });
    } else {
      setProfile({ ...profile, [name]: value });
    }
  };

  const handlePaymentChange = (e) => {
    const { name, value } = e.target;

    if (name === 'mpesaNumber') {
      setPaymentDetails({
        ...paymentDetails,
        mpesaNumber: formatPhoneInput(value),
      });
    } else {
      setPaymentDetails({ ...paymentDetails, [name]: value });
    }
  };

  const handlePasswordChange = (e) => {
    setPasswordForm({
      ...passwordForm,
      [e.target.name]: e.target.value,
    });
  };

  // Save personal profile
  const handleProfileSubmit = async (e) => {
    e.preventDefault();

    if (profile.phone && !PHONE_REGEX.test(profile.phone)) {
      toast.error(
        'Phone number must be exactly 12 digits and start with 2547 or 2541 (e.g., 254712345678)'
      );
      return;
    }

    setSaving(true);

    try {
      await farmerApi.updateProfile({
        name: profile.name,
        phone: profile.phone,
        location: profile.location,
      });

      await refreshUser();
      toast.success('Profile updated successfully');
    } catch (err) {
      console.error(err);
      toast.error(
        err.response?.data?.message || 'Failed to update profile'
      );
    } finally {
      setSaving(false);
    }
  };

  // Save SMS notification preference
  const handleSmsConsentChange = async (e) => {
    const newValue = e.target.checked;
    const previousValue = smsOptIn;

    setSmsOptIn(newValue);
    setSavingSms(true);

    try {
      await farmerApi.updateSmsConsent(newValue);

      toast.success(
        newValue
          ? 'SMS notifications enabled successfully'
          : 'SMS notifications disabled successfully'
      );
    } catch (err) {
      console.error(err);

      // Restore previous preference if saving fails
      setSmsOptIn(previousValue);

      toast.error(
        err.response?.data?.message ||
        'Failed to update SMS notification preference'
      );
    } finally {
      setSavingSms(false);
    }
  };

  // Save payment details
  const handlePaymentSubmit = async (e) => {
    e.preventDefault();

    if (
      paymentDetails.mpesaNumber &&
      !PHONE_REGEX.test(paymentDetails.mpesaNumber)
    ) {
      toast.error(
        'M-Pesa number must be exactly 12 digits and start with 2547 or 2541'
      );
      return;
    }

    if (
      !paymentDetails.mpesaNumber &&
      !paymentDetails.bankAccountNo &&
      paymentDetails.preferredPaymentMethod === 'Bank Transfer'
    ) {
      toast.error('Please add either an M-Pesa number or bank account');
      return;
    }

    setSavingPayment(true);

    try {
      const result = await farmerApi.updatePaymentDetails({
        mpesaNumber: paymentDetails.mpesaNumber,
        bankName: paymentDetails.bankName,
        bankAccountNo: paymentDetails.bankAccountNo,
        bankBranch: paymentDetails.bankBranch,
        preferredPaymentMethod:
          paymentDetails.preferredPaymentMethod,
      });

      if (result.paymentDetails) {
        setPaymentDetails({
          ...paymentDetails,
          ...result.paymentDetails,
        });
      }

      toast.success(
        'Payment details saved — will be verified by staff'
      );
    } catch (err) {
      console.error(err);
      toast.error(
        err.response?.data?.message || 'Failed to save payment details'
      );
    } finally {
      setSavingPayment(false);
    }
  };

  // Change password
  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPasswordError('');

    if (!passwordForm.currentPassword || !passwordForm.newPassword) {
      setPasswordError('Please fill in all password fields');
      return;
    }

    const passCheck = validateStrongPassword(passwordForm.newPassword);

    if (!passCheck.isValid) {
      setPasswordError(passCheck.errors.join(' • '));
      return;
    }

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError('New passwords do not match');
      return;
    }

    setSavingPassword(true);

    try {
      await farmerApi.changePassword({
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
        confirmPassword: passwordForm.confirmPassword,
      });

      toast.success('Password updated successfully');

      setPasswordForm({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      });
    } catch (err) {
      console.error(err);
      setPasswordError(
        err.response?.data?.message || 'Failed to update password'
      );
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) {
    return (
      <div
        className="d-flex justify-content-center align-items-center"
        style={{ minHeight: '60vh' }}
      >
        <div className="text-center">
          <Spinner animation="border" variant="success" />
          <p className="text-muted mt-3 small">Loading profile...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return <Alert variant="danger">{error}</Alert>;
  }

  return (
    <Container fluid className="px-0">
      <PageHeader
        title="My Profile"
        subtitle="Manage your personal information, payment details, notifications, and account security"
      />

      <Row className="g-3 mb-3">
        {/* PERSONAL INFORMATION */}
        <Col lg={7}>
          <Card className="h-100">
            <Card.Header>
              <span>Personal Information</span>
            </Card.Header>

            <Card.Body>
              <Form onSubmit={handleProfileSubmit}>
                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">
                    Member Number
                  </Form.Label>
                  <Form.Control value={profile.memberNo} disabled />
                  <Form.Text className="text-muted">
                    Assigned by the cooperative. Cannot be changed.
                  </Form.Text>
                </Form.Group>

                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">
                    Full Name
                  </Form.Label>
                  <Form.Control
                    name="name"
                    value={profile.name}
                    onChange={handleProfileChange}
                    placeholder="Your full name"
                  />
                </Form.Group>

                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">
                    Email Address
                  </Form.Label>
                  <Form.Control value={profile.email} disabled />
                  <Form.Text className="text-muted">
                    Contact administration to update your email.
                  </Form.Text>
                </Form.Group>

                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">
                    Phone Number
                  </Form.Label>
                  <Form.Control
                    name="phone"
                    value={profile.phone}
                    onChange={handleProfileChange}
                    placeholder="e.g., 254712345678"
                    type="tel"
                    pattern="^(2547|2541)\d{8}$"
                    title="Phone number must be 12 digits and start with 2547 or 2541"
                  />
                  <Form.Text className="text-muted">
                    Must be exactly 12 digits starting with 2547 or 2541.
                  </Form.Text>
                </Form.Group>

                <Form.Group className="mb-4">
                  <Form.Label className="small fw-semibold text-secondary">
                    Location / Village
                  </Form.Label>
                  <Form.Control
                    name="location"
                    value={profile.location}
                    onChange={handleProfileChange}
                    placeholder="e.g., Kathiani"
                  />
                </Form.Group>

                <Button
                  type="submit"
                  variant="success"
                  disabled={saving}
                  size="sm"
                >
                  {saving ? (
                    <>
                      <Spinner
                        as="span"
                        animation="border"
                        size="sm"
                        className="me-2"
                      />
                      Saving...
                    </>
                  ) : 'Save Changes'}
                </Button>
              </Form>
            </Card.Body>
          </Card>
        </Col>

        {/* SECURITY & PASSWORD */}
        <Col lg={5}>
          <Card className="h-100">
            <Card.Header>
              <span>Security & Password</span>
            </Card.Header>

            <Card.Body>
              <Form onSubmit={handlePasswordSubmit}>
                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">
                    Current Password
                  </Form.Label>
                  <InputGroup>
                    <Form.Control
                      type={showCurrent ? 'text' : 'password'}
                      name="currentPassword"
                      value={passwordForm.currentPassword}
                      onChange={handlePasswordChange}
                      placeholder="Enter current password"
                      autoComplete="current-password"
                    />
                    <Button
                      variant="outline-secondary"
                      type="button"
                      onClick={() => setShowCurrent(!showCurrent)}
                    >
                      {showCurrent ? 'HIDE' : 'SHOW'}
                    </Button>
                  </InputGroup>
                </Form.Group>

                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">
                    New Password
                  </Form.Label>
                  <InputGroup>
                    <Form.Control
                      type={showNew ? 'text' : 'password'}
                      name="newPassword"
                      value={passwordForm.newPassword}
                      onChange={handlePasswordChange}
                      placeholder="Enter strong new password"
                      autoComplete="new-password"
                    />
                    <Button
                      variant="outline-secondary"
                      type="button"
                      onClick={() => setShowNew(!showNew)}
                    >
                      {showNew ? 'HIDE' : 'SHOW'}
                    </Button>
                  </InputGroup>
                  <PasswordStrengthMeter password={passwordForm.newPassword} />
                </Form.Group>

                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">
                    Confirm New Password
                  </Form.Label>
                  <InputGroup>
                    <Form.Control
                      type={showConfirm ? 'text' : 'password'}
                      name="confirmPassword"
                      value={passwordForm.confirmPassword}
                      onChange={handlePasswordChange}
                      placeholder="Re-enter new password"
                      autoComplete="new-password"
                    />
                    <Button
                      variant="outline-secondary"
                      type="button"
                      onClick={() => setShowConfirm(!showConfirm)}
                    >
                      {showConfirm ? 'HIDE' : 'SHOW'}
                    </Button>
                  </InputGroup>

                  {passwordForm.confirmPassword &&
                    passwordForm.newPassword !== passwordForm.confirmPassword && (
                      <Form.Text className="text-danger">
                        Passwords do not match
                      </Form.Text>
                    )}

                  {passwordForm.confirmPassword &&
                    passwordForm.newPassword === passwordForm.confirmPassword && (
                      <Form.Text className="text-success">
                        Passwords match
                      </Form.Text>
                    )}
                </Form.Group>

                {passwordError && (
                  <Alert variant="danger" className="py-2 small">
                    {passwordError}
                  </Alert>
                )}

                <Alert variant="light" className="small border">
                  <strong>Password requirements:</strong>
                  <ul className="mb-0 ps-3 mt-1" style={{ fontSize: '0.72rem' }}>
                    <li>At least 8 characters</li>
                    <li>One uppercase and one lowercase letter</li>
                    <li>One number</li>
                    <li>One special character (!@#$%^&*)</li>
                  </ul>
                </Alert>

                <Button
                  type="submit"
                  variant="success"
                  disabled={savingPassword}
                  size="sm"
                >
                  {savingPassword ? 'Updating...' : 'Update Password'}
                </Button>
              </Form>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* PAYMENT DETAILS */}
      <Row className="g-3 mb-3">
        <Col lg={12}>
          <Card>
            <Card.Header className="d-flex justify-content-between align-items-center">
              <span>
                <i className="bi bi-credit-card me-2" />
                Payment Details
              </span>

              {paymentDetails.paymentDetailsVerified ? (
                <Badge bg="success" className="fw-normal">
                  Verified
                </Badge>
              ) : (
                <Badge bg="warning" text="dark" className="fw-normal">
                  Pending Verification
                </Badge>
              )}
            </Card.Header>

            <Card.Body>
              <Alert variant="light" className="small border mb-4">
                These details are used to send your payments. Make sure
                they are correct. Staff will verify them before processing.
              </Alert>

              <Form onSubmit={handlePaymentSubmit}>
                <Form.Group className="mb-4">
                  <Form.Label className="small fw-semibold text-secondary">
                    Preferred Payment Method *
                  </Form.Label>

                  <div>
                    <Form.Check
                      inline
                      type="radio"
                      id="pref-mpesa"
                      name="preferredPaymentMethod"
                      value="M-Pesa"
                      label="M-Pesa"
                      checked={paymentDetails.preferredPaymentMethod === 'M-Pesa'}
                      onChange={handlePaymentChange}
                    />

                    <Form.Check
                      inline
                      type="radio"
                      id="pref-bank"
                      name="preferredPaymentMethod"
                      value="Bank Transfer"
                      label="Bank Transfer"
                      checked={paymentDetails.preferredPaymentMethod === 'Bank Transfer'}
                      onChange={handlePaymentChange}
                    />
                  </div>
                </Form.Group>

                <Row className="g-3">
                  <Col md={6}>
                    <Card className="h-100 border">
                      <Card.Body>
                        <h6 className="fw-semibold mb-3">
                          <i className="bi bi-phone text-success me-2" />
                          M-Pesa
                        </h6>

                        <Form.Group>
                          <Form.Label className="small fw-semibold text-secondary">
                            M-Pesa Phone Number
                          </Form.Label>
                          <Form.Control
                            type="tel"
                            name="mpesaNumber"
                            value={paymentDetails.mpesaNumber}
                            onChange={handlePaymentChange}
                            placeholder="e.g., 254712345678"
                            pattern="^(2547|2541)\d{8}$"
                          />
                          <Form.Text className="text-muted">
                            Must be exactly 12 digits starting with 2547 or 2541.
                          </Form.Text>
                        </Form.Group>
                      </Card.Body>
                    </Card>
                  </Col>

                  <Col md={6}>
                    <Card className="h-100 border">
                      <Card.Body>
                        <h6 className="fw-semibold mb-3">
                          <i className="bi bi-bank text-primary me-2" />
                          Bank Account
                        </h6>

                        <Form.Group className="mb-3">
                          <Form.Label className="small fw-semibold text-secondary">
                            Bank Name
                          </Form.Label>
                          <Form.Select
                            name="bankName"
                            value={paymentDetails.bankName}
                            onChange={handlePaymentChange}
                          >
                            <option value="">Select your bank...</option>
                            {KENYAN_BANKS.map((bank) => (
                              <option key={bank} value={bank}>
                                {bank}
                              </option>
                            ))}
                          </Form.Select>
                        </Form.Group>

                        <Form.Group className="mb-3">
                          <Form.Label className="small fw-semibold text-secondary">
                            Account Number
                          </Form.Label>
                          <Form.Control
                            name="bankAccountNo"
                            value={paymentDetails.bankAccountNo}
                            onChange={handlePaymentChange}
                            placeholder="e.g., 0123456789"
                          />
                        </Form.Group>

                        <Form.Group>
                          <Form.Label className="small fw-semibold text-secondary">
                            Branch (optional)
                          </Form.Label>
                          <Form.Control
                            name="bankBranch"
                            value={paymentDetails.bankBranch}
                            onChange={handlePaymentChange}
                            placeholder="e.g., Machakos Branch"
                          />
                        </Form.Group>
                      </Card.Body>
                    </Card>
                  </Col>
                </Row>

                <div className="mt-4 d-flex justify-content-end">
                  <Button
                    type="submit"
                    variant="success"
                    disabled={savingPayment}
                    size="sm"
                  >
                    {savingPayment ? 'Saving...' : 'Save Payment Details'}
                  </Button>
                </div>
              </Form>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* SMS NOTIFICATION PREFERENCES */}
      <Row className="g-3">
        <Col lg={12}>
          <Card>
            <Card.Header>
              <i className="bi bi-bell me-2" />
              Notification Preferences
            </Card.Header>

            <Card.Body>
              <div className="d-flex justify-content-between align-items-center flex-wrap gap-3">
                <div>
                  <h6 className="fw-semibold mb-1">
                    Receive SMS Notifications
                  </h6>

                  <p className="text-muted small mb-0">
                    Allow Kaliluni to send SMS messages about your
                    coffee deliveries and relevant cooperative updates.
                    You can change this preference at any time.
                  </p>
                </div>

                <Form.Check
                  type="switch"
                  id="farmer-sms-consent"
                  label={smsOptIn ? 'Enabled' : 'Disabled'}
                  checked={smsOptIn}
                  disabled={savingSms}
                  onChange={handleSmsConsentChange}
                  className="fw-semibold"
                />
              </div>

              {savingSms && (
                <div className="mt-3 text-muted small">
                  <Spinner
                    animation="border"
                    size="sm"
                    className="me-2"
                  />
                  Saving your notification preference...
                </div>
              )}

              <Alert variant="info" className="small mt-3 mb-0">
                <i className="bi bi-info-circle me-2" />
                SMS delivery also depends on the cooperative's global
                notification settings and mobile network availability.
              </Alert>
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
};

export default FarmerProfile;
