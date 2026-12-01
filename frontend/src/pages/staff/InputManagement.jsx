import { useEffect, useState } from 'react';
import { Container, Card, Spinner, Row, Col, Button, Modal, Form, Nav, Badge, Alert, Dropdown } from 'react-bootstrap';
import { staffApi } from '../../api/staffApi';
import { paymentApi } from '../../api/paymentApi';
import { formatCurrency, formatDate } from '../../utils/formatters';
import DataTable from '../../components/common/DataTable';
import PageHeader from '../../components/common/PageHeader';
import { toast } from 'react-toastify';

// Import export libraries
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

const InputManagement = () => {
  const [tab, setTab] = useState('requests'); // 'requests' | 'history'
  const [inputs, setInputs] = useState([]);
  const [inventory, setInventory] = useState([]); // ⭐ NEW
  const [loading, setLoading] = useState(true);
  
  const [defaultPercentage, setDefaultPercentage] = useState(25);

  // Issue Modal
  const [showModal, setShowModal] = useState(false);
  const [selected, setSelected] = useState(null);
  const [unitCost, setUnitCost] = useState('');
  
  // Payment Method States
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  
  const [submitting, setSubmitting] = useState(false);
  const [sendingStk, setSendingStk] = useState(false);

  const loadData = async () => {
    try {
      setLoading(true);
      const data = await staffApi.getAllInputs();
      setInputs(data);
    } catch (err) {
      toast.error('Failed to load inputs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { 
    loadData(); 
    
    // Fetch Input Settings (Upfront %)
    staffApi.getInputSettings()
      .then(data => {
        if (data?.inputUpfrontPercentage !== undefined) {
          setDefaultPercentage(data.inputUpfrontPercentage);
        }
      })
      .catch(console.error);

    // ⭐ NEW: Fetch Admin's Inventory
    staffApi.getFarmInputs()
      .then(data => setInventory(data))
      .catch(console.error);

  }, []);

  const handleStatusUpdate = async (id, status) => {
    try {
      await staffApi.updateInputStatus(id, status);
      toast.success(`Request ${status.toLowerCase()}`);
      loadData();
    } catch (err) {
      toast.error('Failed to update status');
    }
  };

  const openIssueModal = (input) => {
    setSelected(input);
    
    // ⭐ AUTOMATE PRICE: Match the input request name to the inventory item name
    const matchedItem = inventory.find(i => 
      i.name.toLowerCase().trim() === input.inputType.toLowerCase().trim()
    );
    
    if (matchedItem) {
      setUnitCost(String(matchedItem.price));
    } else {
      setUnitCost(''); // Leave blank if not found in inventory
    }
    
    setPaymentMethod('Cash'); 
    setReference('');         
    setShowModal(true);
  };

  const handleSendStk = async () => {
    if (!formUpfront || formUpfront <= 0) {
      return toast.error('Unit cost must be entered first');
    }
    
    setSendingStk(true);
    try {
      const res = await paymentApi.collectMpesa({
        farmerId: selected.farmerId,
        amount: formUpfront,
        description: `Input: ${selected.inputType}`
      });
      toast.success('M-Pesa prompt sent! Waiting for farmer.');
      setReference(res.checkoutRequestId || 'STK-SENT');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to send STK push');
    } finally {
      setSendingStk(false);
    }
  };

  const handleIssueSubmit = async (e) => {
    e.preventDefault();
    if (formUpfront > 0 && paymentMethod !== 'Cash' && !reference.trim()) {
       return toast.error('Please enter a reference number');
    }

    setSubmitting(true);
    try {
      await staffApi.issueInput(selected.id, { 
        unitCost: Number(unitCost), 
        upfrontPercentage: Number(defaultPercentage),
        paymentMethod: paymentMethod,
        reference: reference.trim()
      });
      toast.success('Input issued and financials applied!');
      setShowModal(false);
      loadData();
    } catch (err) {
      toast.error('Failed to issue input');
    } finally {
      setSubmitting(false);
    }
  };

  const requests = inputs.filter(i => i.status === 'Requested' || i.status === 'Approved');
  const history = inputs.filter(i => i.status === 'Issued' || i.status === 'Rejected');

  // ============================================
  // Export Functions
  // ============================================
  const exportToExcel = () => {
    const dataToExport = history.map(h => ({
      'Date': formatDate(h.date),
      'Member No': h.memberNo,
      'Farmer Name': h.farmerName,
      'Input Type': h.inputType,
      'Quantity': `${h.quantity} ${h.unit}`,
      'Total Cost (KES)': h.totalCost,
      'Paid Upfront (KES)': h.upfrontAmount,
      'Deducted (KES)': h.deductedAmount,
      'Payment Method': h.upfrontPaymentMethod || 'N/A',
      'Status': h.status
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Issued Inputs');
    XLSX.writeFile(wb, `Farm_Inputs_History_${new Date().toISOString().slice(0,10)}.xlsx`);
    toast.success('Excel downloaded');
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    
    doc.text('Kaliluni Farmers Co-op - Issued Inputs History', 14, 15);
    doc.setFontSize(10);
    doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 22);

    const tableColumn = ["Date", "Member No", "Farmer", "Input", "Cost", "Upfront", "Status"];
    const tableRows = [];

    history.forEach(h => {
      const rowData = [
        formatDate(h.date),
        h.memberNo,
        h.farmerName,
        `${h.inputType} (${h.quantity} ${h.unit})`,
        formatCurrency(h.totalCost),
        formatCurrency(h.upfrontAmount),
        h.status
      ];
      tableRows.push(rowData);
    });

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 30,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [40, 167, 69] } // Green header
    });

    doc.save(`Farm_Inputs_History_${new Date().toISOString().slice(0,10)}.pdf`);
    toast.success('PDF downloaded');
  };

  const requestColumns = [
    { key: 'date', label: 'Date', render: (v) => <span className="text-muted small">{formatDate(v)}</span> },
    { key: 'memberNo', label: 'Member No.', render: (v) => <code>{v}</code> },
    { key: 'farmerName', label: 'Farmer', render: (v) => <span className="fw-semibold">{v}</span> },
    { key: 'inputType', label: 'Requested Item', render: (v, row) => <div><div className="fw-semibold">{v}</div><small className="text-muted">{row.quantity} {row.unit} {row.description && `- ${row.description}`}</small></div> },
    { 
      key: 'status', label: 'Status', 
      render: (v) => <Badge bg={v === 'Approved' ? 'success' : 'warning'} text={v === 'Requested' ? 'dark' : undefined}>{v}</Badge> 
    },
    {
      key: 'actions', label: 'Actions',
      render: (_, row) => (
        <div className="d-flex gap-2">
          {row.status === 'Requested' && (
            <>
              <Button size="sm" variant="outline-success" onClick={() => handleStatusUpdate(row.id, 'Approved')}>Approve</Button>
              <Button size="sm" variant="outline-danger" onClick={() => handleStatusUpdate(row.id, 'Rejected')}>Reject</Button>
            </>
          )}
          {row.status === 'Approved' && (
            <Button size="sm" variant="success" onClick={() => openIssueModal(row)}>Issue to Farmer</Button>
          )}
        </div>
      )
    }
  ];

  const historyColumns = [
    { key: 'date', label: 'Date', render: (v) => <span className="text-muted small">{formatDate(v)}</span> },
    { key: 'memberNo', label: 'Member No.', render: (v) => <code>{v}</code> },
    { key: 'farmerName', label: 'Farmer' },
    { key: 'inputType', label: 'Input', render: (v, row) => <div>{v} <small className="text-muted">({row.quantity} {row.unit})</small></div> },
    { key: 'totalCost', label: 'Total Cost', render: (v) => formatCurrency(v) },
    { 
      key: 'upfrontAmount', 
      label: 'Paid Upfront', 
      render: (v, row) => (
        <div>
          <span className="text-success fw-bold">{formatCurrency(v)}</span> 
          <br/>
          <small className="text-muted">{row.upfrontPercentage}% ({row.upfrontPaymentMethod})</small>
        </div>
      ) 
    },
    { key: 'deductedAmount', label: 'Deducted', render: (v) => <span className="text-danger">{formatCurrency(v)}</span> },
  ];

  if (loading) return <div className="text-center py-5"><Spinner animation="border" variant="success" /></div>;

  const formTotal = (Number(selected?.quantity) || 0) * (Number(unitCost) || 0);
  const formUpfront = formTotal * (Number(defaultPercentage) / 100); 
  const formDeducted = formTotal - formUpfront;

  return (
    <Container fluid className="px-0">
      <PageHeader title="Farm Input Management" subtitle="Approve requests and issue inputs to farmers" />

      <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white border-bottom p-0 d-flex justify-content-between align-items-center pr-3">
          <Nav variant="tabs" className="payment-tabs flex-grow-1 border-0">
            <Nav.Item><Nav.Link active={tab === 'requests'} onClick={() => setTab('requests')}>Pending Requests {requests.length > 0 && <Badge bg="danger" className="ms-2">{requests.length}</Badge>}</Nav.Link></Nav.Item>
            <Nav.Item><Nav.Link active={tab === 'history'} onClick={() => setTab('history')}>Issued History</Nav.Link></Nav.Item>
          </Nav>

          {/* EXPORT BUTTONS - Only show on History Tab */}
          {tab === 'history' && history.length > 0 && (
            <Dropdown align="end">
              <Dropdown.Toggle variant="outline-secondary" size="sm" id="dropdown-export" className="me-3">
                <i className="bi bi-download me-1"></i> Export Data
              </Dropdown.Toggle>
              <Dropdown.Menu>
                <Dropdown.Item onClick={exportToExcel}>
                  <i className="bi bi-file-earmark-excel text-success me-2"></i> Download as Excel
                </Dropdown.Item>
                <Dropdown.Item onClick={exportToPDF}>
                  <i className="bi bi-file-earmark-pdf text-danger me-2"></i> Download as PDF
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown>
          )}
        </Card.Header>
        
        <Card.Body className="p-0">
          {tab === 'requests' ? (
             requests.length === 0 ? <div className="text-center py-5 text-muted">No pending requests.</div> :
             <DataTable columns={requestColumns} data={requests} itemsPerPage={10} />
          ) : (
             history.length === 0 ? <div className="text-center py-5 text-muted">No input history yet.</div> :
             <DataTable columns={historyColumns} data={history} itemsPerPage={10} />
          )}
        </Card.Body>
      </Card>

      {/* Issue Modal */}
      <Modal show={showModal} onHide={() => setShowModal(false)} centered backdrop="static">
        <Modal.Header closeButton><Modal.Title>Issue Input to Farmer</Modal.Title></Modal.Header>
        <Form onSubmit={handleIssueSubmit}>
          <Modal.Body>
            {selected && (
              <>
                <Alert variant="info" className="small">
                  Issuing <strong>{selected.quantity} {selected.unit}</strong> of <strong>{selected.inputType}</strong> to <strong>{selected.farmerName}</strong>.
                </Alert>
                
                <Form.Group className="mb-3">
                  <Form.Label>Unit Cost (KES) *</Form.Label>
                  <Form.Control type="number" min="0" required value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder="e.g. 2500" />
                </Form.Group>

                {formUpfront > 0 && (
                  <Row className="mt-3 p-3 bg-light rounded border">
                    <Col md={6}>
                      <Form.Group>
                        <Form.Label>Payment Method *</Form.Label>
                        <Form.Select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                          <option value="Cash">Cash</option>
                          <option value="M-Pesa STK">M-Pesa (STK Push)</option>
                          <option value="M-Pesa Code">M-Pesa (Manual Code)</option>
                          <option value="Bank Transfer">Bank Transfer</option>
                        </Form.Select>
                      </Form.Group>
                    </Col>
                    <Col md={6}>
                      <Form.Group>
                        <Form.Label>
                          Reference {paymentMethod !== 'Cash' ? '*' : '(Optional)'}
                        </Form.Label>
                        <Form.Control 
                          type="text" 
                          placeholder={
                            paymentMethod === 'M-Pesa STK' ? 'Click Send Prompt below' : 
                            paymentMethod === 'M-Pesa Code' ? 'e.g. QK12AB34CD' : 
                            paymentMethod === 'Bank Transfer' ? 'e.g. TRF-12345' : 
                            'e.g. Voucher #'
                          }
                          value={reference}
                          onChange={(e) => setReference(e.target.value)}
                          required={paymentMethod !== 'Cash'}
                        />
                      </Form.Group>
                    </Col>
                    
                    {paymentMethod === 'M-Pesa STK' && (
                      <Col xs={12} className="mt-3">
                        <Button 
                          variant="outline-success" 
                          className="w-100" 
                          onClick={handleSendStk} 
                          disabled={sendingStk || !formUpfront}
                        >
                          {sendingStk ? 'Sending Prompt...' : `Send M-Pesa Prompt (KES ${formUpfront.toLocaleString()})`}
                        </Button>
                      </Col>
                    )}
                  </Row>
                )}

                <div className="border rounded p-3 mt-3 bg-light small">
                  <div className="d-flex justify-content-between mb-1">
                    <span>Total Cost:</span> 
                    <strong>{formatCurrency(formTotal)}</strong>
                  </div>
                  <div className="d-flex justify-content-between mb-1 text-success">
                    <span>Paid Upfront ({defaultPercentage}%):</span> 
                    <strong>{formatCurrency(formUpfront)}</strong>
                  </div>
                  <div className="d-flex justify-content-between border-top pt-1 mt-1 text-danger">
                    <span>To be Deducted from Payment:</span> 
                    <strong>{formatCurrency(formDeducted)}</strong>
                  </div>
                </div>
              </>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline-secondary" size="sm" onClick={() => setShowModal(false)}>Cancel</Button>
            <Button variant="success" size="sm" type="submit" disabled={submitting}>{submitting ? 'Issuing...' : 'Confirm Issue'}</Button>
          </Modal.Footer>
        </Form>
      </Modal>
    </Container>
  );
};

export default InputManagement;