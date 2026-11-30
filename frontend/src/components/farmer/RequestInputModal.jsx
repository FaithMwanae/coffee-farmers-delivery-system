import { useState, useEffect } from 'react';
import { Modal, Form, Button, Spinner, Alert, Row, Col } from 'react-bootstrap';
import { farmerApi } from '../../api/farmerApi';
import { toast } from 'react-toastify';
import { formatCurrency } from '../../utils/formatters';

const RequestInputModal = ({ show, onHide, onSuccess }) => {
  const [inventory, setInventory] = useState([]);
  const [loadingInventory, setLoadingInventory] = useState(false);
  
  const [selectedInputId, setSelectedInputId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Load inventory when modal opens
  useEffect(() => {
    if (show) {
      loadInventory();
      // Reset form
      setSelectedInputId('');
      setQuantity(1);
      setDescription('');
    }
  }, [show]);

  const loadInventory = async () => {
    try {
      setLoadingInventory(true);
      const data = await farmerApi.getInputInventory();
      setInventory(data);
    } catch (err) {
      console.error(err);
      toast.error('Failed to load available inputs');
    } finally {
      setLoadingInventory(false);
    }
  };

  const selectedInput = inventory.find((i) => i.id === Number(selectedInputId));
  const estimatedTotal = selectedInput ? Number(selectedInput.price) * Number(quantity) : 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedInputId || !quantity) {
      toast.error('Please select an input and quantity');
      return;
    }

    setSubmitting(true);
    try {
      await farmerApi.requestInput({
        inputType: selectedInput.name,
        quantity: Number(quantity),
        unit: selectedInput.unit,
        description: description.trim(),
      });
      toast.success('Input request submitted to staff!');
      if (onSuccess) await onSuccess();
      onHide();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to submit request');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal show={show} onHide={onHide} centered backdrop="static">
      <Modal.Header closeButton={!submitting}>
        <Modal.Title style={{ fontSize: '1.05rem' }}>Request Farm Input</Modal.Title>
      </Modal.Header>
      
      {loadingInventory ? (
        <Modal.Body className="text-center py-5">
          <Spinner animation="border" variant="success" />
          <p className="text-muted mt-3 small">Loading available inputs...</p>
        </Modal.Body>
      ) : (
        <Form onSubmit={handleSubmit}>
          <Modal.Body>
            <Alert variant="light" className="small border mb-3">
              <i className="bi bi-info-circle me-1"></i>
              Select from the available inputs below. Staff will review, approve, and call you to pick it up.
            </Alert>

            {inventory.length === 0 ? (
              <Alert variant="warning" className="small mb-0">
                <i className="bi bi-exclamation-triangle me-2"></i>
                No inputs are currently available for request. Please check back later.
              </Alert>
            ) : (
              <>
                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold text-secondary">Select Input *</Form.Label>
                  <Form.Select
                    value={selectedInputId}
                    onChange={(e) => setSelectedInputId(e.target.value)}
                    required
                    disabled={submitting}
                  >
                    <option value="">Choose an input...</option>
                    {inventory.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({item.unit}) — {formatCurrency(item.price)}
                      </option>
                    ))}
                  </Form.Select>
                </Form.Group>

                {selectedInput && (
                  <>
                    <Row className="mb-3">
                      <Col xs={12}>
                        <Form.Group>
                          <Form.Label className="small fw-semibold text-secondary">
                            Quantity ({selectedInput.unit}) *
                          </Form.Label>
                          <Form.Control
                            type="number"
                            min="1"
                            value={quantity}
                            onChange={(e) => setQuantity(e.target.value)}
                            required
                            disabled={submitting}
                          />
                        </Form.Group>
                      </Col>
                    </Row>

                    <Form.Group className="mb-3">
                      <Form.Label className="small fw-semibold text-secondary">Notes / Description</Form.Label>
                      <Form.Control
                        as="textarea"
                        rows={2}
                        placeholder="e.g. DAP for top dressing"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        disabled={submitting}
                      />
                    </Form.Group>

                    <Alert variant="info" className="small mb-0">
                      <div className="d-flex justify-content-between mb-2">
                        <span>Estimated Total Cost:</span>
                        <strong>{formatCurrency(estimatedTotal)}</strong>
                      </div>
                      <div className="d-flex justify-content-between border-top pt-2">
                        <span>Estimated Upfront (25%):</span>
                        <strong>{formatCurrency(estimatedTotal * 0.25)}</strong>
                      </div>
                    </Alert>
                  </>
                )}
              </>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline-secondary" size="sm" onClick={onHide} disabled={submitting}>
              Cancel
            </Button>
            <Button 
              variant="success" 
              size="sm" 
              type="submit" 
              disabled={submitting || !selectedInputId || inventory.length === 0}
            >
              {submitting ? <><Spinner as="span" animation="border" size="sm" className="me-2" />Submitting...</> : 'Submit Request'}
            </Button>
          </Modal.Footer>
        </Form>
      )}
    </Modal>
  );
};

export default RequestInputModal;