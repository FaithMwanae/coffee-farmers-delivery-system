import { useEffect, useState } from 'react';
import { Container, Card, Form, Button, Alert, Row, Col, Spinner } from 'react-bootstrap';
import { staffApi } from '../../api/staffApi';
import PageHeader from '../../components/common/PageHeader';
import FarmerSearchSelect from '../../components/forms/FarmerSearchSelect';
import ReceiptCard from '../../components/common/ReceiptCard';
import { toast } from 'react-toastify';
import { formatWeight } from '../../utils/formatters';

// 1. Define the exact quality options
const QUALITY_OPTIONS = [
  { value: 'Good', label: 'Good (Ripe Cherries)' },
  { value: 'Fair', label: 'Fair (Minor Defects)' },
  { value: 'Unripe', label: '❌ Reject: Unripe Cherries' },
  { value: 'Overripe', label: '❌ Reject: Overripe Cherries' },
  { value: 'Fermented', label: '❌ Reject: Fermented Cherries' },
  { value: 'Poor', label: '❌ Reject: Poor Quality' },
];

// 2. Define which values trigger a rejection
const REJECTED_QUALITIES = ['Unripe', 'Overripe', 'Fermented', 'Poor'];

const RecordDelivery = () => {
  const [farmers, setFarmers] = useState([]);
  const [form, setForm] = useState({
    farmerId: '',
    weight: '',
    quality: 'Good',
    notes: '',
  });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [lastReceipt, setLastReceipt] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = async () => {
      try {
        const data = await staffApi.getAllFarmers();
        setFarmers(data);
      } catch (err) {
        setError('Failed to load farmers');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
    // If they change the quality, clear any previous receipt display
    if (e.target.name === 'quality') {
      setLastReceipt(null);
      setError('');
    }
  };

  const handleFarmerChange = (farmerId) => {
    setForm({ ...form, farmerId });
    setLastReceipt(null);
    setError('');
  };

  // Check if current selection is a rejection
  const isRejected = REJECTED_QUALITIES.includes(form.quality);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLastReceipt(null);

    if (!form.farmerId || !form.weight) {
      setError('Please select a farmer and enter weight');
      return;
    }

    if (Number(form.weight) <= 0) {
      setError('Weight must be greater than zero');
      return;
    }

    setSubmitting(true);
    try {
      const response = await staffApi.recordDelivery(form);

      // Check if the backend rejected the delivery
      if (response.isRejected) {
        toast.error(response.message || 'Delivery REJECTED. Coffee quality is unacceptable.');
        setError(`Delivery REJECTED: ${form.quality} coffee cannot be accepted. It will not be added to the farmer's total.`);
        setLastReceipt(null); // Ensure no receipt is shown
      } else {
        // Delivery accepted
        const updatedFarmers = await staffApi.getAllFarmers();
        setFarmers(updatedFarmers);
        
        const updatedFarmer = updatedFarmers.find(
          (f) => String(f.id) === String(form.farmerId)
        );

        setLastReceipt({
          ...response.delivery,
          cumulativeTotal:
            response.delivery?.cumulativeTotal ??
            (updatedFarmer
              ? Number(updatedFarmer.totalDelivered || updatedFarmer.total_delivered || 0)
              : Number(response.delivery?.weight || 0)),
        });

        toast.success(`Delivery recorded — Receipt ${response.delivery?.receipt}`);
      }
      
      // Reset form fields (keep farmer empty, reset to Good)
      setForm({ farmerId: '', weight: '', quality: 'Good', notes: '' });
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Failed to record delivery');
      toast.error('Failed to record delivery');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div className="d-flex justify-content-center align-items-center" style={{ minHeight: '60vh' }}>
        <div className="text-center">
          <Spinner animation="border" variant="success" />
          <p className="text-muted mt-3 small">Loading farmers...</p>
        </div>
      </div>
    );
  }

  return (
    <Container fluid className="px-0">
      <PageHeader
        title="Record Coffee Delivery"
        subtitle="Log a new cherry delivery and perform quality control"
      />

      <Row className="g-3">
        {/* ============================== */}
        {/* DELIVERY FORM */}
        {/* ============================== */}
        <Col lg={7}>
          <Card className="border-0 shadow-sm">
            <Card.Header className="bg-white border-bottom" style={{ padding: '14px 20px' }}>
              <span className="fw-semibold" style={{ fontSize: '0.9rem' }}>
                Delivery Details
              </span>
            </Card.Header>
            <Card.Body style={{ padding: '20px' }}>
              {error && <Alert variant="danger" className="py-2 small fw-semibold">{error}</Alert>}

              <Form onSubmit={handleSubmit}>
                <div className="mb-3">
                  <FarmerSearchSelect
                    farmers={farmers}
                    value={form.farmerId}
                    onChange={handleFarmerChange}
                    required
                  />
                </div>

                <Row>
                  <Col md={6}>
                    <Form.Group className="mb-3">
                      <Form.Label className="small fw-semibold text-secondary">
                        Weight (kg) *
                      </Form.Label>
                      <Form.Control
                        type="number"
                        name="weight"
                        min="1"
                        step="0.1"
                        placeholder="e.g., 78.5"
                        value={form.weight}
                        onChange={handleChange}
                        required
                        style={{ fontSize: '0.9rem' }}
                      />
                    </Form.Group>
                  </Col>
                  <Col md={6}>
                    <Form.Group className="mb-3">
                      <Form.Label className="small fw-semibold text-secondary">
                        Quality Grade *
                      </Form.Label>
                      <Form.Select
                        name="quality"
                        value={form.quality}
                        onChange={handleChange}
                        style={{ fontSize: '0.9rem' }}
                      >
                        {QUALITY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </Form.Select>
                    </Form.Group>
                  </Col>
                </Row>

                <Form.Group className="mb-4">
                  <Form.Label className="small fw-semibold text-secondary">
                    Notes (Optional)
                  </Form.Label>
                  <Form.Control
                    as="textarea"
                    rows={3}
                    name="notes"
                    placeholder="Any additional observations..."
                    value={form.notes}
                    onChange={handleChange}
                    style={{ fontSize: '0.9rem' }}
                  />
                </Form.Group>

                {/* 🚨 REJECTION WARNING */}
                {isRejected && (
                  <Alert variant="danger" className="mb-4 small">
                    <i className="bi bi-exclamation-triangle-fill me-2"></i>
                    <strong>Warning:</strong> This coffee will be <strong>REJECTED</strong>. The delivery will be logged for audit purposes, but <strong>will not count</strong> towards the farmer's total delivered weight.
                  </Alert>
                )}

                <Button
                  type="submit"
                  variant={isRejected ? 'danger' : 'success'}
                  disabled={submitting}
                  className="w-100"
                  size="sm"
                  style={{ fontSize: '0.9rem', padding: '10px' }}
                >
                  {submitting ? (
                    <>
                      <Spinner as="span" animation="border" size="sm" className="me-2" />
                      Processing...
                    </>
                  ) : isRejected ? (
                    'REJECT Delivery'
                  ) : (
                    'Record Delivery & Print Receipt'
                  )}
                </Button>
              </Form>
            </Card.Body>
          </Card>
        </Col>

        {/* ============================== */}
        {/* RECEIPT PREVIEW */}
        {/* ============================== */}
        <Col lg={5}>
          <Card className="border-0 shadow-sm h-100">
            <Card.Header className="bg-white border-bottom no-print" style={{ padding: '14px 20px' }}>
              <span className="fw-semibold" style={{ fontSize: '0.9rem' }}>
                Last Receipt
              </span>
            </Card.Header>
            <Card.Body style={{ padding: '20px' }}>
              {!lastReceipt ? (
                <div className="text-center py-5 no-print">
                  <i className="bi bi-receipt text-muted" style={{ fontSize: '2.5rem' }}></i>
                  <p className="text-muted mt-3 mb-0 small">
                    No accepted deliveries in this session yet.
                  </p>
                </div>
              ) : (
                <>
                  <div className="print-receipt">
                    <ReceiptCard
                      variant="print"
                      showQr
                      qrValue={`${window.location.origin}/verify/${
                        lastReceipt.receipt || lastReceipt.receipt_no
                      }`}
                      receiptNo={lastReceipt.receipt || lastReceipt.receipt_no}
                      date={lastReceipt.date || new Date()}
                      farmerName={lastReceipt.farmerName || lastReceipt.farmer_name}
                      memberNo={lastReceipt.memberNo || lastReceipt.member_no}
                      location={lastReceipt.location}
                      weight={lastReceipt.weight}
                      cumulativeTotal={lastReceipt.cumulativeTotal}
                      quality={lastReceipt.quality}
                      status={lastReceipt.status || 'Processed'}
                    />
                  </div>

                  <div className="mt-3 no-print">
                    <div
                      className="text-white p-2 rounded text-center small fw-semibold"
                      style={{ background: '#1f2937', letterSpacing: '0.3px' }}
                    >
                      {lastReceipt.farmerName || lastReceipt.farmer_name}'s Total:{' '}
                      {formatWeight(lastReceipt.cumulativeTotal)}
                    </div>
                  </div>

                  <Button
                    variant="outline-secondary"
                    size="sm"
                    className="w-100 mt-3 no-print"
                    onClick={handlePrint}
                    style={{ fontSize: '0.85rem' }}
                  >
                    <i className="bi bi-printer me-1"></i>
                    Print Receipt
                  </Button>
                </>
              )}
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
};

export default RecordDelivery;