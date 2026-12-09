import { useEffect, useState } from 'react';
import {
  Container,
  Card,
  Spinner,
  Row,
  Col,
  Button,
  Modal,
  Form,
  Nav,
  Badge,
  Alert,
  Dropdown,
} from 'react-bootstrap';

import { staffApi } from '../../api/staffApi';
import { paymentApi } from '../../api/paymentApi';
import {
  formatCurrency,
  formatDate,
} from '../../utils/formatters';

import DataTable from '../../components/common/DataTable';
import PageHeader from '../../components/common/PageHeader';
import { toast } from 'react-toastify';

import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

const InputManagement = () => {
  const [tab, setTab] = useState('requests');
  const [inputs, setInputs] = useState([]);
  const [loading, setLoading] = useState(true);

  const [defaultPercentage, setDefaultPercentage] = useState(25);

  const [showModal, setShowModal] = useState(false);
  const [selected, setSelected] = useState(null);

  const [unitCost, setUnitCost] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [reference, setReference] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [sendingStk, setSendingStk] = useState(false);

  const [issuedInput, setIssuedInput] = useState(null);
  const [stkSent, setStkSent] = useState(false);

  // ⭐ Store the transaction ID returned by collectMpesa
  const [issuedTransactionId, setIssuedTransactionId] = useState(null);

  // ⭐ Download date range
  const [downloadRange, setDownloadRange] = useState('yearly');

  // ============================================
  // LOAD INPUTS
  // ============================================
  const loadData = async () => {
    try {
      setLoading(true);
      const data = await staffApi.getAllInputs();
      setInputs(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Load inputs error:', error);
      toast.error('Failed to load inputs.');
    } finally {
      setLoading(false);
    }
  };

  // ============================================
  // LOAD SETTINGS
  // ============================================
  useEffect(() => {
    loadData();

    staffApi.getInputSettings()
      .then((data) => {
        if (data?.inputUpfrontPercentage !== undefined) {
          setDefaultPercentage(
            Number(data.inputUpfrontPercentage)
          );
        }
      })
      .catch((error) => {
        console.error('Input settings error:', error);
      });
  }, []);

  // ============================================
  // POLL FOR STK PAYMENT CONFIRMATION
  // ============================================
  useEffect(() => {
    if (!stkSent || !issuedTransactionId) return;

    let attempts = 0;
    const maxAttempts = 24; // 120 seconds

    const pollInterval = setInterval(async () => {
      attempts++;
      try {
        const status = await paymentApi.queryStkPayment(issuedTransactionId);

        const dbStatus = status?.currentDatabaseStatus;
        if (dbStatus === 'Completed') {
          clearInterval(pollInterval);
          toast.success('✅ Payment confirmed. Input is fully paid.');
          setShowModal(false);
          setSelected(null);
          setIssuedInput(null);
          setIssuedTransactionId(null);
          setStkSent(false);
          loadData();
          return;
        }
        if (dbStatus === 'Failed') {
          clearInterval(pollInterval);
          toast.error('❌ Payment failed. You can retry sending the M-Pesa prompt.');
          setStkSent(false);
          setIssuedTransactionId(null);
          setReference('');
          loadData();
          return;
        }

        const daraja = status?.darajaResponse || {};
        const resultCode = String(daraja.ResultCode ?? '');
        const errorCode = String(daraja.errorCode || '');

        // 500.001.1001 & 500.002.1001 = Safaricom still processing, keep polling
        if (
          errorCode === '500.002.1001' ||
          errorCode === '500.001.1001'
        ) {
          console.log(`Poll ${attempts}: Still processing (Safaricom busy)...`);
          if (attempts >= maxAttempts) {
            clearInterval(pollInterval);
            toast.warning('⏰ Status check timed out. Please verify on the Transactions page.');
          }
          return;
        }

        if (resultCode === '0') {
          clearInterval(pollInterval);
          toast.success('✅ Payment confirmed. Input is fully paid.');
          setShowModal(false);
          setSelected(null);
          setIssuedInput(null);
          setIssuedTransactionId(null);
          setStkSent(false);
          loadData();
          return;
        }

        if (resultCode === '1037' || resultCode === '1032') {
          clearInterval(pollInterval);
          toast.error('❌ Farmer cancelled the prompt or it timed out. You can retry.');
          setStkSent(false);
          setIssuedTransactionId(null);
          setReference('');
          loadData();
          return;
        }

        if (resultCode === '1' || resultCode === '2001') {
          clearInterval(pollInterval);
          toast.error(
            resultCode === '1'
              ? '❌ Insufficient M-Pesa balance.'
              : '❌ Invalid M-Pesa PIN entered.'
          );
          setStkSent(false);
          setIssuedTransactionId(null);
          setReference('');
          loadData();
          return;
        }
      } catch (err) {
        const errCode = err.response?.data?.details?.errorCode;
        if (
          errCode === '500.002.1001' ||
          errCode === '500.001.1001'
        ) {
          console.log(`Poll ${attempts}: Still processing (caught 500)...`);
        } else {
          console.error('STK poll error:', err);
        }
      }

      if (attempts >= maxAttempts) {
        clearInterval(pollInterval);
        toast.warning('⏰ Status check timed out. Please verify on the Transactions page.');
      }
    }, 5000);

    return () => clearInterval(pollInterval);
  }, [stkSent, issuedTransactionId]);

  // ============================================
  // CALCULATIONS
  // ============================================
  const formTotal =
    (Number(selected?.quantity) || 0) *
    (Number(unitCost) || 0);

  const formUpfront =
    formTotal * (Number(defaultPercentage) / 100);

  const formDeducted = formTotal - formUpfront;

  // ============================================
  // APPROVE / REJECT REQUEST
  // ============================================
  const handleStatusUpdate = async (id, status) => {
    try {
      await staffApi.updateInputStatus(id, status);
      toast.success(
        `Request ${status.toLowerCase()} successfully.`
      );
      await loadData();
    } catch (error) {
      console.error('Input status error:', error);
      toast.error(
        error.response?.data?.message ||
        'Failed to update input request.'
      );
    }
  };

  // ============================================
  // OPEN ISSUE MODAL
  // ============================================
  const openIssueModal = (input) => {
    setSelected(input);
    setUnitCost(
      input.defaultPrice != null
        ? String(input.defaultPrice)
        : ''
    );
    setPaymentMethod('Cash');
    setReference('');
    setIssuedInput(null);
    setIssuedTransactionId(null);
    setStkSent(false);
    setShowModal(true);
  };

  // ============================================
  // OPEN RETRY STK MODAL FROM HISTORY
  // ============================================
  const openRetryStkModal = (input) => {
    setSelected(input);
    setIssuedInput(input);
    setPaymentMethod('M-Pesa STK');
    setReference('');
    setIssuedTransactionId(null);
    setStkSent(false);
    setShowModal(true);
  };

  // ============================================
  // CLOSE MODAL
  // ============================================
  const closeModal = () => {
    if (submitting || sendingStk) return;
    setShowModal(false);
    setSelected(null);
    setIssuedInput(null);
    setIssuedTransactionId(null);
    setStkSent(false);
  };

  // ============================================
  // ISSUE INPUT FIRST
  // ============================================
  const handleIssueSubmit = async (e) => {
    e.preventDefault();

    if (!selected) {
      return toast.error('No input selected.');
    }

    const cost = Number(unitCost);
    const percentage = Number(defaultPercentage);

    if (!Number.isFinite(cost) || cost <= 0) {
      return toast.error('Enter a valid unit cost.');
    }

    if (
      !Number.isFinite(percentage) ||
      percentage < 0 ||
      percentage > 100
    ) {
      return toast.error('Invalid upfront percentage.');
    }

    if (
      formUpfront > 0 &&
      paymentMethod !== 'Cash' &&
      paymentMethod !== 'M-Pesa STK' &&
      !reference.trim()
    ) {
      return toast.error('Please enter the payment reference.');
    }

    if (paymentMethod === 'M-Pesa STK' && stkSent) {
      return toast.error(
        'An STK prompt has already been sent for this input.'
      );
    }

    setSubmitting(true);

    try {
      const result = await staffApi.issueInput(selected.id, {
        unitCost: cost,
        upfrontPercentage: percentage,
        paymentMethod,
        reference: reference.trim(),
      });

      if (!result?.success) {
        throw new Error(
          result?.message || 'Input issuance failed.'
        );
      }

      const savedInput = result.input;

      if (!savedInput?.id) {
        throw new Error(
          'Input was issued, but the server did not return its saved ID. Check the input record before retrying.'
        );
      }

      setIssuedInput(savedInput);
      toast.success('Input issued and financial details saved.');

      if (
        paymentMethod === 'M-Pesa STK' &&
        Number(savedInput.upfrontAmount) > 0
      ) {
        await loadData();
        return;
      }

      setShowModal(false);
      setSelected(null);
      setIssuedInput(null);
      await loadData();
    } catch (error) {
      console.error('Issue input error:', error);
      toast.error(
        error.response?.data?.message ||
        error.message ||
        'Failed to issue input.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // ============================================
  // SEND STK AFTER INPUT HAS BEEN SAVED
  // ============================================
  const handleSendStk = async () => {
    if (!issuedInput?.id || !selected?.farmerId) {
      return toast.error(
        'Please save the input before sending an M-Pesa prompt.'
      );
    }

    if (
      !issuedInput.upfrontAmount ||
      Number(issuedInput.upfrontAmount) <= 0
    ) {
      return toast.error('No upfront payment is required.');
    }

    if (stkSent) {
      return toast.error('An STK prompt has already been sent.');
    }

    setSendingStk(true);

    try {
      const response = await paymentApi.collectMpesa({
        farmerId: selected.farmerId,
        inputId: issuedInput.id,
        accountRef: `INPUT-${issuedInput.id}`,
        description: `Input payment: ${selected.inputType}`,
      });

      if (response?.success === false) {
        throw new Error(
          response.message || 'STK request was unsuccessful.'
        );
      }

      setStkSent(true);
      setReference(
        response.checkoutRequestId ||
        response.CheckoutRequestID ||
        'STK request submitted'
      );

      setIssuedTransactionId(response.transactionId);

      toast.success(
        'M-Pesa prompt submitted. Waiting for farmer confirmation.'
      );

      await loadData();
    } catch (error) {
      console.error('STK push error:', error);
      toast.error(
        error.response?.data?.message ||
        error.message ||
        'Failed to send M-Pesa prompt.'
      );
    } finally {
      setSendingStk(false);
    }
  };

  // ============================================
  // REQUESTS AND HISTORY
  // ============================================
  const requests = inputs.filter(
    (input) =>
      input.status === 'Requested' ||
      input.status === 'Approved'
  );

  const history = inputs.filter(
    (input) =>
      input.status === 'Issued' ||
      input.status === 'Rejected'
  );

  // ============================================
  // DOWNLOAD HELPERS (date range)
  // ============================================
  const fetchFilteredData = async (statusFilter) => {
    const data = await staffApi.getFilteredInputs(downloadRange);

    if (statusFilter === 'Pending') {
      return data.filter(
        (d) => d.status === 'Requested' || d.status === 'Approved'
      );
    }
    if (statusFilter === 'Issued') {
      return data.filter((d) => d.status === 'Issued');
    }
    return data;
  };

  // ============================================
  // EXPORT EXCEL (by range)
  // ============================================
  const exportToExcel = async (statusFilter) => {
    try {
      const filtered = await fetchFilteredData(statusFilter);

      const dataToExport = filtered.map((input) => ({
        Date: formatDate(input.date),
        'Member No': input.memberNo,
        'Farmer Name': input.farmerName,
        'Input Type': input.inputType,
        Quantity: `${input.quantity} ${input.unit}`,
        'Total Cost (KES)': input.totalCost,
        'Upfront Amount (KES)': input.upfrontAmount,
        'Upfront Payment Status':
          input.upfrontPaymentStatus || 'Pending',
        'Deducted (KES)': input.deductedAmount,
        'Payment Method':
          input.upfrontPaymentMethod || 'N/A',
        'Payment Reference':
          input.upfrontPaymentReference || '',
        Status: input.status,
      }));

      const worksheet =
        XLSX.utils.json_to_sheet(dataToExport);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        workbook,
        worksheet,
        `${statusFilter} Inputs`
      );

      XLSX.writeFile(
        workbook,
        `${statusFilter}_Inputs_${downloadRange}_${new Date()
          .toISOString()
          .slice(0, 10)}.xlsx`
      );

      toast.success(`Excel downloaded (${downloadRange})`);
    } catch (err) {
      console.error('Excel download error:', err);
      toast.error('Failed to download Excel.');
    }
  };

  // ============================================
  // EXPORT PDF (by range)
  // ============================================
  const exportToPDF = async (statusFilter) => {
    try {
      const filtered = await fetchFilteredData(statusFilter);

      const doc = new jsPDF();
      doc.text(
        `Kaliluni - ${statusFilter} Inputs (${downloadRange})`,
        14,
        15
      );
      doc.setFontSize(10);
      doc.text(
        `Generated on: ${new Date().toLocaleString()}`,
        14,
        22
      );

      const columns = [
        'Date',
        'Member No',
        'Farmer',
        'Input',
        'Cost',
        'Upfront',
        'Payment Status',
        'Status',
      ];

      const rows = filtered.map((input) => [
        formatDate(input.date),
        input.memberNo,
        input.farmerName,
        `${input.inputType} (${input.quantity} ${input.unit})`,
        formatCurrency(input.totalCost),
        formatCurrency(input.upfrontAmount),
        input.upfrontPaymentStatus || 'Pending',
        input.status,
      ]);

      autoTable(doc, {
        head: [columns],
        body: rows,
        startY: 30,
        styles: { fontSize: 7 },
        headStyles: { fillColor: [40, 167, 69] },
      });

      doc.save(
        `${statusFilter}_Inputs_${downloadRange}_${new Date()
          .toISOString()
          .slice(0, 10)}.pdf`
      );

      toast.success(`PDF downloaded (${downloadRange})`);
    } catch (err) {
      console.error('PDF download error:', err);
      toast.error('Failed to download PDF.');
    }
  };

  // ============================================
  // PAYMENT STATUS BADGE
  // ============================================
  const getPaymentBadge = (status) => {
    const value = status || 'Pending';

    const variants = {
      Paid: 'success',
      Completed: 'success',
      Pending: 'warning',
      Failed: 'danger',
      'Not Required': 'secondary',
    };

    return (
      <Badge bg={variants[value] || 'secondary'}>
        {value}
      </Badge>
    );
  };

  // ============================================
  // REQUEST TABLE
  // ============================================
  const requestColumns = [
    {
      key: 'date',
      label: 'Date',
      render: (value) => (
        <span className="text-muted small">
          {formatDate(value)}
        </span>
      ),
    },
    {
      key: 'memberNo',
      label: 'Member No.',
      render: (value) => <code>{value}</code>,
    },
    {
      key: 'farmerName',
      label: 'Farmer',
      render: (value) => (
        <span className="fw-semibold">{value}</span>
      ),
    },
    {
      key: 'inputType',
      label: 'Requested Item',
      render: (value, row) => (
        <div>
          <div className="fw-semibold">{value}</div>
          <small className="text-muted">
            {row.quantity} {row.unit}
            {row.description && ` - ${row.description}`}
          </small>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (value) => (
        <Badge
          bg={value === 'Approved' ? 'success' : 'warning'}
          text={value === 'Requested' ? 'dark' : undefined}
        >
          {value}
        </Badge>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (_, row) => (
        <div className="d-flex gap-2">
          {row.status === 'Requested' && (
            <>
              <Button
                size="sm"
                variant="outline-success"
                onClick={() =>
                  handleStatusUpdate(row.id, 'Approved')
                }
              >
                Approve
              </Button>

              <Button
                size="sm"
                variant="outline-danger"
                onClick={() =>
                  handleStatusUpdate(row.id, 'Rejected')
                }
              >
                Reject
              </Button>
            </>
          )}

          {row.status === 'Approved' && (
            <Button
              size="sm"
              variant="success"
              onClick={() => openIssueModal(row)}
            >
              Issue to Farmer
            </Button>
          )}
        </div>
      ),
    },
  ];

  // ============================================
  // HISTORY TABLE
  // ============================================
  const historyColumns = [
    {
      key: 'date',
      label: 'Date',
      render: (value) => (
        <span className="text-muted small">
          {formatDate(value)}
        </span>
      ),
    },
    {
      key: 'memberNo',
      label: 'Member No.',
      render: (value) => <code>{value}</code>,
    },
    {
      key: 'farmerName',
      label: 'Farmer',
    },
    {
      key: 'inputType',
      label: 'Input',
      render: (value, row) => (
        <div>
          {value}
          <small className="text-muted">
            {' '}({row.quantity} {row.unit})
          </small>
        </div>
      ),
    },
    {
      key: 'totalCost',
      label: 'Total Cost',
      render: (value) => formatCurrency(value),
    },
    {
      key: 'upfrontAmount',
      label: 'Upfront Amount',
      render: (value, row) => (
        <div>
          <span className="text-success fw-bold">
            {formatCurrency(value)}
          </span>
          <br />
          <small className="text-muted">
            {row.upfrontPercentage}% (
            {row.upfrontPaymentMethod})
          </small>
          <br />
          {getPaymentBadge(row.upfrontPaymentStatus)}
        </div>
      ),
    },
    {
      key: 'deductedAmount',
      label: 'Deducted',
      render: (value) => (
        <span className="text-danger">
          {formatCurrency(value)}
        </span>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (_, row) => {
        const canTriggerStk =
          row.status === 'Issued' &&
          row.upfrontPaymentMethod === 'M-Pesa STK' &&
          Number(row.upfrontAmount) > 0 &&
          (row.upfrontPaymentStatus === 'Failed' ||
            (row.upfrontPaymentStatus === 'Pending' &&
              !row.mpesaCheckoutId));

        if (!canTriggerStk) return null;

        return (
          <Button
            size="sm"
            variant="outline-success"
            onClick={() => openRetryStkModal(row)}
          >
            {row.upfrontPaymentStatus === 'Failed'
              ? 'Retry STK'
              : 'Send STK'}
          </Button>
        );
      },
    },
  ];

  // ============================================
  // LOADING
  // ============================================
  if (loading) {
    return (
      <div className="text-center py-5">
        <Spinner animation="border" variant="success" />
      </div>
    );
  }

  // ============================================
  // MAIN UI
  // ============================================
  return (
    <Container fluid className="px-0">
      <PageHeader
        title="Farm Input Management"
        subtitle="Approve requests and issue inputs to farmers"
      />

      <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white border-bottom p-0 d-flex justify-content-between align-items-center pe-3">
          <Nav
            variant="tabs"
            className="payment-tabs flex-grow-1 border-0"
          >
            <Nav.Item>
              <Nav.Link
                active={tab === 'requests'}
                onClick={() => setTab('requests')}
              >
                Pending Requests
                {requests.length > 0 && (
                  <Badge bg="danger" className="ms-2">
                    {requests.length}
                  </Badge>
                )}
              </Nav.Link>
            </Nav.Item>

            <Nav.Item>
              <Nav.Link
                active={tab === 'history'}
                onClick={() => setTab('history')}
              >
                Issued History
              </Nav.Link>
            </Nav.Item>
          </Nav>

          {tab === 'history' && history.length > 0 && (
            <Dropdown align="end">
              <Dropdown.Toggle
                variant="outline-secondary"
                size="sm"
                id="dropdown-export"
                className="me-3"
              >
                <i className="bi bi-download me-1"></i>
                Download
              </Dropdown.Toggle>

              <Dropdown.Menu>
                <Dropdown.Item
                  disabled
                  style={{ fontWeight: 'bold', color: '#1a4d2e' }}
                >
                  Select Date Range:
                </Dropdown.Item>
                <Dropdown.Item
                  onClick={() => setDownloadRange('daily')}
                  active={downloadRange === 'daily'}
                >
                  Daily
                </Dropdown.Item>
                <Dropdown.Item
                  onClick={() => setDownloadRange('weekly')}
                  active={downloadRange === 'weekly'}
                >
                  Weekly
                </Dropdown.Item>
                <Dropdown.Item
                  onClick={() => setDownloadRange('monthly')}
                  active={downloadRange === 'monthly'}
                >
                  Monthly
                </Dropdown.Item>
                <Dropdown.Item
                  onClick={() => setDownloadRange('yearly')}
                  active={downloadRange === 'yearly'}
                >
                  Yearly
                </Dropdown.Item>

                <Dropdown.Divider />

                <Dropdown.Item onClick={() => exportToExcel('Pending')}>
                  <i className="bi bi-file-earmark-excel text-success me-2"></i>
                  Pending (Excel)
                </Dropdown.Item>
                <Dropdown.Item onClick={() => exportToPDF('Pending')}>
                  <i className="bi bi-file-earmark-pdf text-danger me-2"></i>
                  Pending (PDF)
                </Dropdown.Item>

                <Dropdown.Divider />

                <Dropdown.Item onClick={() => exportToExcel('Issued')}>
                  <i className="bi bi-file-earmark-excel text-success me-2"></i>
                  Issued (Excel)
                </Dropdown.Item>
                <Dropdown.Item onClick={() => exportToPDF('Issued')}>
                  <i className="bi bi-file-earmark-pdf text-danger me-2"></i>
                  Issued (PDF)
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown>
          )}
        </Card.Header>

        <Card.Body className="p-0">
          {tab === 'requests' ? (
            requests.length === 0 ? (
              <div className="text-center py-5 text-muted">
                No pending requests.
              </div>
            ) : (
              <DataTable
                columns={requestColumns}
                data={requests}
                itemsPerPage={10}
              />
            )
          ) : history.length === 0 ? (
            <div className="text-center py-5 text-muted">
              No input history yet.
            </div>
          ) : (
            <DataTable
              columns={historyColumns}
              data={history}
              itemsPerPage={10}
            />
          )}
        </Card.Body>
      </Card>

      {/* ========================================
          ISSUE INPUT MODAL
      ======================================== */}
      <Modal
        show={showModal}
        onHide={closeModal}
        centered
        backdrop="static"
      >
        <Modal.Header closeButton={!submitting && !sendingStk}>
          <Modal.Title>
            Issue Input to Farmer
          </Modal.Title>
        </Modal.Header>

        <Form onSubmit={handleIssueSubmit}>
          <Modal.Body>
            {selected && (
              <>
                <Alert variant="info" className="small">
                  Issuing{' '}
                  <strong>
                    {selected.quantity} {selected.unit}
                  </strong>{' '}
                  of{' '}
                  <strong>{selected.inputType}</strong> to{' '}
                  <strong>{selected.farmerName}</strong>.
                </Alert>

                {issuedInput ? (
                  <Alert variant="success">
                    <strong>Input successfully issued.</strong>
                    <div className="small mt-2">
                      Input ID: {issuedInput.id}
                      <br />
                      Upfront amount:{' '}
                      {formatCurrency(issuedInput.upfrontAmount)}
                      <br />
                      Deduction amount:{' '}
                      {formatCurrency(issuedInput.deductedAmount)}
                    </div>
                  </Alert>
                ) : (
                  <>
                    <Form.Group className="mb-3">
                      <Form.Label>
                        Unit Cost (KES) *
                      </Form.Label>

                      <Form.Control
                        type="number"
                        min="0.01"
                        step="0.01"
                        required
                        value={unitCost}
                        onChange={(e) =>
                          setUnitCost(e.target.value)
                        }
                        placeholder="e.g. 2500"
                      />
                    </Form.Group>

                    <Form.Group className="mb-3">
                      <Form.Label>
                        Upfront Percentage (%)
                      </Form.Label>

                      <Form.Control
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={defaultPercentage}
                        onChange={(e) =>
                          setDefaultPercentage(e.target.value)
                        }
                      />
                    </Form.Group>

                    {formUpfront > 0 && (
                      <Row className="mt-3 p-3 bg-light rounded border">
                        <Col md={6}>
                          <Form.Group>
                            <Form.Label>
                              Payment Method *
                            </Form.Label>

                            <Form.Select
                              value={paymentMethod}
                              onChange={(e) => {
                                setPaymentMethod(e.target.value);
                                setReference('');
                              }}
                            >
                              <option value="Cash">
                                Cash
                              </option>

                              <option value="M-Pesa STK">
                                M-Pesa (STK Push)
                              </option>

                              <option value="M-Pesa Code">
                                M-Pesa (Manual Code)
                              </option>

                              <option value="Bank Transfer">
                                Bank Transfer
                              </option>
                            </Form.Select>
                          </Form.Group>
                        </Col>

                        <Col md={6}>
                          <Form.Group>
                            <Form.Label>
                              Reference{' '}
                              {paymentMethod !== 'Cash' &&
                              paymentMethod !== 'M-Pesa STK'
                                ? '*'
                                : '(Optional)'}
                            </Form.Label>

                            <Form.Control
                              type="text"
                              placeholder={
                                paymentMethod === 'M-Pesa STK'
                                  ? 'Generated after sending prompt'
                                  : paymentMethod === 'M-Pesa Code'
                                  ? 'e.g. QK12AB34CD'
                                  : paymentMethod === 'Bank Transfer'
                                  ? 'e.g. TRF-12345'
                                  : 'e.g. Voucher number'
                              }
                              value={reference}
                              onChange={(e) =>
                                setReference(e.target.value)
                              }
                              required={
                                paymentMethod !== 'Cash' &&
                                paymentMethod !== 'M-Pesa STK'
                              }
                              disabled={
                                paymentMethod === 'M-Pesa STK'
                              }
                            />
                          </Form.Group>
                        </Col>
                      </Row>
                    )}

                    <div className="border rounded p-3 mt-3 bg-light small">
                      <div className="d-flex justify-content-between mb-1">
                        <span>Total Cost:</span>
                        <strong>
                          {formatCurrency(formTotal)}
                        </strong>
                      </div>

                      <div className="d-flex justify-content-between mb-1 text-success">
                        <span>
                          Upfront ({defaultPercentage}%):
                        </span>
                        <strong>
                          {formatCurrency(formUpfront)}
                        </strong>
                      </div>

                      <div className="d-flex justify-content-between border-top pt-1 mt-1 text-danger">
                        <span>To be Deducted:</span>
                        <strong>
                          {formatCurrency(formDeducted)}
                        </strong>
                      </div>
                    </div>
                  </>
                )}

                {issuedInput &&
                  paymentMethod === 'M-Pesa STK' &&
                  Number(issuedInput.upfrontAmount) > 0 && (
                    <Alert variant="warning" className="mt-3">
                      {stkSent ? (
                        <>
                          <strong>
                            STK request submitted.
                          </strong>
                          <div className="small mt-1">
                            Waiting for the farmer to enter their
                            M-Pesa PIN and for Safaricom to confirm
                            the payment.
                          </div>

                          <div className="small mt-2">
                            Reference: {reference}
                          </div>
                        </>
                      ) : (
                        <>
                          <strong>
                            Ready to send M-Pesa prompt.
                          </strong>

                          <div className="small mt-1">
                            Amount:{' '}
                            {formatCurrency(
                              issuedInput.upfrontAmount
                            )}
                          </div>

                          <Button
                            variant="outline-success"
                            className="w-100 mt-3"
                            onClick={handleSendStk}
                            disabled={sendingStk}
                          >
                            {sendingStk
                              ? 'Sending Prompt...'
                              : `Send M-Pesa Prompt (${formatCurrency(
                                  issuedInput.upfrontAmount
                                )})`}
                          </Button>
                        </>
                      )}
                    </Alert>
                  )}
              </>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={closeModal}
              disabled={submitting || sendingStk}
            >
              Close
            </Button>

            {!issuedInput && (
              <Button
                variant="success"
                size="sm"
                type="submit"
                disabled={submitting || sendingStk}
              >
                {submitting
                  ? 'Issuing...'
                  : 'Confirm Issue'}
              </Button>
            )}

            {issuedInput && (
              <Button
                variant="success"
                size="sm"
                onClick={closeModal}
                disabled={sendingStk}
              >
                Finish
              </Button>
            )}
          </Modal.Footer>
        </Form>
      </Modal>
    </Container>
  );
};

export default InputManagement;