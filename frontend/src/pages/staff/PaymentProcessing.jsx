
import { useEffect, useState, useMemo, useCallback } from 'react';
import {
  Container, Card, Badge, Spinner, Alert, Row, Col, Button,
  Modal, Form, Nav,
} from 'react-bootstrap';

import { paymentApi } from '../../api/paymentApi';
import {
  formatCurrency,
  formatWeight,
  formatDate,
} from '../../utils/formatters';

import DataTable from '../../components/common/DataTable';
import PageHeader from '../../components/common/PageHeader';
import StatsCard from '../../components/common/StatsCard';
import PaymentVoucherModal from '../../components/staff/PaymentVoucherModal';
import { toast } from 'react-toastify';

const PAYMENT_METHODS = ['M-Pesa', 'Bank Transfer', 'Cash'];

const METHOD_VARIANTS = {
  'M-Pesa': 'success',
  'Bank Transfer': 'primary',
  Cash: 'warning',
};

const ACTIVE_PAYMENT_STATUSES = ['Pending', 'Processing'];

const PaymentProcessing = () => {
  const [tab, setTab] = useState('pending');

  const [payments, setPayments] = useState([]);
  const [released, setReleased] = useState([]);

  const [loading, setLoading] = useState(true);
  const [releasedLoading, setReleasedLoading] = useState(false);
  const [error, setError] = useState('');

  const [releasing, setReleasing] = useState(false);
  const [resolvingId, setResolvingId] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Release modal
  const [showModal, setShowModal] = useState(false);
  const [selected, setSelected] = useState(null);
  const [method, setMethod] = useState('M-Pesa');
  const [reference, setReference] = useState('');

  // Voucher modal
  const [showVoucher, setShowVoucher] = useState(false);
  const [voucherPayment, setVoucherPayment] = useState(null);

  // ============================================
  // LOAD PENDING PAYMENTS
  // ============================================

  const loadPending = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);

    try {
      const data = await paymentApi.getSchedule();

      setPayments(Array.isArray(data) ? data : []);
      setError('');
    } catch (err) {
      console.error('Failed to load payment schedule:', err);

      if (!silent) {
        setError(
          err.response?.data?.message ||
          'Failed to load payment schedule'
        );
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // ============================================
  // LOAD RELEASED PAYMENTS
  // ============================================

  const loadReleased = useCallback(async (silent = false) => {
    if (!silent) setReleasedLoading(true);

    try {
      const data = await paymentApi.getReleased();

      setReleased(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to load payment history:', err);
    } finally {
      if (!silent) setReleasedLoading(false);
    }
  }, []);

  // ============================================
  // INITIAL LOAD
  // ============================================

  useEffect(() => {
    loadPending();
    loadReleased();
  }, [loadPending, loadReleased]);

  // ============================================
  // AUTOMATIC M-PESA STATUS POLLING
  // ============================================

  useEffect(() => {
    const hasActiveMpesaPayments = released.some((payment) => {
      return (
        ACTIVE_PAYMENT_STATUSES.includes(payment.status) &&
        payment.method === 'M-Pesa'
      );
    });

    if (!hasActiveMpesaPayments) return undefined;

    const interval = setInterval(() => {
      loadReleased(true);
    }, 10000);

    return () => clearInterval(interval);
  }, [released, loadReleased]);

  // ============================================
  // MANUAL REFRESH
  // ============================================

  const handleManualRefresh = async () => {
    setIsRefreshing(true);

    try {
      await Promise.all([
        loadPending(true),
        loadReleased(true),
      ]);

      toast.success('Payment data refreshed');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleMarkFailed = async (row) => {
    if (resolvingId) return;

    const warning = row.hasDarajaRef
      ? `This payout (${row.reference}) was submitted to Safaricom. Confirm on the Safaricom M-Pesa portal that it did NOT go through before marking it Failed to allow retry.`
      : `Mark this unconfirmed payout for ${row.farmerName} (${formatCurrency(row.amount)}) as Failed so you can retry?`;

    if (!window.confirm(warning)) return;

    setResolvingId(row.id);

    try {
      const res = await paymentApi.markFailed(
        row.id,
        row.hasDarajaRef
          ? 'Marked failed by staff after missing Safaricom callback.'
          : 'Marked failed by staff (unconfirmed before Safaricom submission).'
      );

      toast.success(res.message || 'Payout marked as Failed.');
      await Promise.all([loadPending(true), loadReleased(true)]);
    } catch (err) {
      toast.error(
        err.response?.data?.message || 'Failed to update payout status.'
      );
    } finally {
      setResolvingId(null);
    }
  };

  // ============================================
  // OPEN RELEASE MODAL
  // ============================================

  const openRelease = (payment) => {
    setSelected(payment);

    setMethod(
      payment.preferredPaymentMethod || 'M-Pesa'
    );

    setReference('');
    setShowModal(true);
  };

  const closeModal = () => {
    if (releasing) return;

    setShowModal(false);
    setSelected(null);
  };

  // ============================================
  // CONFIRM PAYMENT RELEASE
  // ============================================

  const handleConfirmRelease = async () => {
    if (!selected || releasing) return;

    if (method !== 'M-Pesa' && !reference.trim()) {
      toast.error('Please enter a reference number');
      return;
    }

    const farmerId = selected.farmerId ?? selected.id;

    if (!farmerId) {
      toast.error('Farmer ID is missing');
      return;
    }

    const amount = Number(
      selected.net ?? selected.netPayable
    );

    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error('Invalid payment amount');
      return;
    }

    setReleasing(true);

    try {
      const result = await paymentApi.release(farmerId, {
        amount,
        method,
        reference:
          method === 'M-Pesa'
            ? undefined
            : reference.trim(),
      });

      toast.success(
        result.message ||
        `Payment initiated for ${
          selected.farmerName || selected.name
        }`
      );

      // Create voucher for manual payment methods.
      if (method !== 'M-Pesa') {
        setVoucherPayment({
          id: result.transaction?.id || Date.now(),
          farmerId,
          farmerName:
            selected.farmerName || selected.name,
          memberNo: selected.memberNo,
          phone: selected.phone,
          amount,
          method,
          reference: reference.trim(),
          date: new Date().toISOString(),
          releasedBy: 'You',
          status: 'Completed',
        });

        setShowVoucher(true);
      }

      setShowModal(false);
      setSelected(null);

      await Promise.all([
        loadPending(),
        loadReleased(),
      ]);

      // Show the M-Pesa transaction in payment history.
      if (method === 'M-Pesa') {
        setTab('released');
      }
    } catch (err) {
      console.error('Payment release error:', err);

      toast.error(
        err.response?.data?.message ||
        err.response?.data?.details?.errorMessage ||
        'Failed to release payment'
      );
    } finally {
      setReleasing(false);
    }
  };

  // ============================================
  // PENDING PAYMENT TOTALS
  // ============================================

  const totals = useMemo(() => {
    return payments.reduce(
      (acc, payment) => {
        acc.gross += Number(payment.gross) || 0;

        acc.net += Number(
          payment.net ?? payment.netPayable
        ) || 0;

        acc.advances += Number(payment.advances) || 0;
        acc.deductions += Number(payment.deductions) || 0;

        if (
          !payment.status ||
          payment.status === 'Pending'
        ) {
          acc.pending += 1;
        }

        return acc;
      },
      {
        gross: 0,
        net: 0,
        advances: 0,
        deductions: 0,
        pending: 0,
      }
    );
  }, [payments]);

  // ============================================
  // RELEASED PAYMENT TOTALS
  // ============================================

  const releasedTotals = useMemo(() => {
    return released.reduce(
      (acc, payment) => {
        const amount = Number(payment.amount) || 0;

        if (payment.status === 'Completed') {
          acc.completedTotal += amount;

          acc.byMethod[payment.method] =
            (acc.byMethod[payment.method] || 0) + amount;
        } else if (
          ACTIVE_PAYMENT_STATUSES.includes(payment.status)
        ) {
          acc.pendingTotal += amount;
        }

        return acc;
      },
      {
        completedTotal: 0,
        pendingTotal: 0,
        byMethod: {},
      }
    );
  }, [released]);

  // ============================================
  // CSV EXPORT
  // ============================================

  const handleExportCSV = () => {
    const isPending = tab === 'pending';

    const rows = isPending ? payments : released;

    const header = isPending
      ? [
          'Member No',
          'Farmer',
          'Phone',
          'Weight',
          'Rate',
          'Gross',
          'Advances',
          'Deductions',
          'Paid',
          'Net',
          'Status',
        ]
      : [
          'Member No',
          'Farmer',
          'Phone',
          'Amount',
          'Method',
          'Reference',
          'Date',
          'Status',
        ];

    const data = rows.map((payment) => {
      if (isPending) {
        return [
          payment.memberNo || '',
          payment.farmerName || payment.name || '',
          payment.phone || '',
          payment.totalWeight || 0,
          payment.rate || 0,
          payment.gross || 0,
          payment.advances || 0,
          payment.deductions || 0,
          payment.payments || 0,
          payment.net ?? payment.netPayable ?? 0,
          payment.status || 'Pending',
        ];
      }

      return [
        payment.memberNo || '',
        payment.farmerName || '',
        payment.phone || '',
        payment.amount || 0,
        payment.method || '',
        payment.reference || '',
        payment.date ? formatDate(payment.date) : '',
        payment.status || '',
      ];
    });

    const csv = [header, ...data]
      .map((row) =>
        row
          .map((value) =>
            `"${String(value).replace(/"/g, '""')}"`
          )
          .join(',')
      )
      .join('\n');

    const blob = new Blob([csv], {
      type: 'text/csv;charset=utf-8;',
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;

    link.download =
      `payments-${isPending ? 'pending' : 'released'}-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`;

    link.click();

    URL.revokeObjectURL(url);

    toast.success('CSV exported');
  };

  // ============================================
  // PENDING TABLE COLUMNS
  // ============================================

  const pendingColumns = [
    {
      key: 'memberNo',
      label: 'Member No.',
      render: (value) => (
        <code className="small">{value}</code>
      ),
    },
    {
      key: 'farmerName',
      label: 'Farmer',
      render: (value, row) => (
        <div>
          <div className="fw-semibold">
            {value || row.name}
          </div>

          {row.phone && (
            <small className="text-muted">
              {row.phone}
            </small>
          )}
        </div>
      ),
    },
    {
      key: 'totalWeight',
      label: 'Weight',
      render: (value) => (
        <span className="num">{formatWeight(value)}</span>
      ),
    },
    {
      key: 'gross',
      label: 'Gross',
      render: (value) => (
        <span className="num">
          {formatCurrency(value)}
        </span>
      ),
    },
    {
      key: 'advances',
      label: 'Advances',
      render: (value) => (
        <span className="num text-danger">
          − {formatCurrency(value)}
        </span>
      ),
    },
    {
      key: 'deductions',
      label: 'Deductions',
      render: (value, row) => (
        <div>
          <span className="num text-danger">
            − {formatCurrency(value)}
          </span>
          {(Number(row.cooperativeFee) > 0 || Number(row.loanInterest) > 0) && (
            <div className="text-muted" style={{ fontSize: '0.7rem' }}>
              {[
                Number(row.manualDeductions) > 0
                  ? `Inputs: ${formatCurrency(row.manualDeductions)}`
                  : null,
                Number(row.cooperativeFee) > 0
                  ? `Fee: ${formatCurrency(row.cooperativeFee)}`
                  : null,
                Number(row.loanInterest) > 0
                  ? `Int: ${formatCurrency(row.loanInterest)}`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'payments',
      label: 'Paid',
      render: (value) => (
        <span className="num text-muted">
          − {formatCurrency(value)}
        </span>
      ),
    },
    {
      key: 'net',
      label: 'Net Pay',
      render: (value, row) => (
        <span className="num fw-bold text-success">
          {formatCurrency(value ?? row.netPayable)}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (value) => {
        const status = value || 'Pending';

        return (
          <Badge
            bg={
              ['Paid', 'Released'].includes(status)
                ? 'success'
                : status === 'Processing'
                  ? 'info'
                  : 'warning'
            }
            text={
              ['Pending', 'Processing'].includes(status)
                ? 'dark'
                : undefined
            }
          >
            {status}
          </Badge>
        );
      },
    },
    {
      key: 'actions',
      label: '',
      render: (_, row) =>
        ['Paid', 'Released'].includes(row.status) ? (
          <Button
            size="sm"
            variant="outline-secondary"
            disabled
          >
            <i className="bi bi-check2 me-1" />
            Paid
          </Button>
        ) : (
          <Button
            size="sm"
            variant="success"
            onClick={() => openRelease(row)}
            disabled={
              ['Processing', 'Pending Approval'].includes(row.status)
            }
          >
            <i className="bi bi-send me-1" />
            Release
          </Button>
        ),
    },
  ];

  // ============================================
  // RELEASED TABLE COLUMNS
  // ============================================

  const releasedColumns = [
    {
      key: 'date',
      label: 'Date',
      render: (value) => (
        <span className="small text-muted">
          {formatDate(value)}
        </span>
      ),
    },
    {
      key: 'memberNo',
      label: 'Member No.',
      render: (value) => (
        <code className="small">{value}</code>
      ),
    },
    {
      key: 'farmerName',
      label: 'Farmer',
      render: (value, row) => (
        <div>
          <div className="fw-semibold">{value}</div>

          {row.phone && (
            <small className="text-muted">
              {row.phone}
            </small>
          )}
        </div>
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      render: (value) => (
        <span className="num fw-bold text-success">
          {formatCurrency(value)}
        </span>
      ),
    },
    {
      key: 'method',
      label: 'Method',
      render: (value) => (
        <Badge
          bg={METHOD_VARIANTS[value] || 'secondary'}
          className="fw-normal"
        >
          {value || '—'}
        </Badge>
      ),
    },
    {
      key: 'reference',
      label: 'Reference',
      render: (value, row) =>
        value ? (
          <div>
            <code className="small">{value}</code>
            {row.receipt && (
              <div className="small text-success">
                Receipt: <code>{row.receipt}</code>
              </div>
            )}
          </div>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'releasedBy',
      label: 'By',
      render: (value) => (
        <span className="small text-muted">
          {value || '—'}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (value, row) => {
        const badge =
          value === 'Pending' ? (
            <Badge
              bg="warning"
              text="dark"
              className="pulse-badge"
            >
              <Spinner
                animation="border"
                size="sm"
                className="me-1"
                style={{
                  width: '10px',
                  height: '10px',
                  borderWidth: '2px',
                }}
              />
              Pending
            </Badge>
          ) : value === 'Processing' ? (
            <Badge bg="info" text="dark">
              <Spinner
                animation="border"
                size="sm"
                className="me-1"
                style={{
                  width: '10px',
                  height: '10px',
                  borderWidth: '2px',
                }}
              />
              Processing
            </Badge>
          ) : value === 'Failed' ? (
            <Badge bg="danger">Failed</Badge>
          ) : value === 'Completed' ? (
            <Badge bg="success">Completed</Badge>
          ) : (
            <Badge bg="secondary">
              {value || 'Unknown'}
            </Badge>
          );

        return (
          <div>
            {badge}
            {row.notes && ['Failed', 'Pending'].includes(value) && (
              <div
                className="small text-muted mt-1"
                style={{ maxWidth: '240px', whiteSpace: 'normal' }}
              >
                {row.notes}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      label: '',
      render: (_, row) => {
        if (row.status === 'Completed') {
          return (
            <Button
              size="sm"
              variant="outline-secondary"
              onClick={() => {
                setVoucherPayment(row);
                setShowVoucher(true);
              }}
            >
              <i className="bi bi-receipt me-1" />
              Voucher
            </Button>
          );
        }

        if (row.status === 'Pending' && row.method === 'M-Pesa') {
          const createdMs = Date.parse(row.createdAt || row.date || '');
          const isStale =
            !row.hasDarajaRef ||
            (Number.isFinite(createdMs) &&
              Date.now() - createdMs >= 10 * 60 * 1000);

          if (!isStale) return null;

          return (
            <Button
              size="sm"
              variant="outline-danger"
              onClick={() => handleMarkFailed(row)}
              disabled={resolvingId === row.id}
            >
              {resolvingId === row.id ? 'Updating...' : 'Mark Failed'}
            </Button>
          );
        }

        return null;
      },
    },
  ];

  // ============================================
  // CURRENT TAB DATA
  // ============================================

  const isPendingTab = tab === 'pending';

  const displayLoading = isPendingTab
    ? loading
    : releasedLoading;

  const rowsForTable = isPendingTab
    ? payments
    : released;

  const columns = isPendingTab
    ? pendingColumns
    : releasedColumns;

  // ============================================
  // RENDER
  // ============================================

  return (
    <Container fluid className="px-0">
      <style>{`
        .num {
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
        }

        .payment-tabs .nav-link {
          color: var(--kl-muted);
          font-weight: 500;
          border: none;
          border-bottom: 2px solid transparent;
          padding: 10px 16px;
          border-radius: 0;
        }

        .payment-tabs .nav-link:hover {
          color: var(--kl-primary);
        }

        .payment-tabs .nav-link.active {
          color: var(--kl-primary);
          background: transparent;
          border-bottom-color: var(--kl-primary);
        }

        .pulse-badge {
          animation: pulse 2s infinite;
        }

        @keyframes pulse {
          0% { opacity: 1; }
          50% { opacity: 0.7; }
          100% { opacity: 1; }
        }
      `}</style>

      <PageHeader
        title="Payment Processing"
        subtitle={`Season ${new Date().getFullYear()} — ${
          totals.pending
        } farmer${totals.pending === 1 ? '' : 's'} pending release`}
        action={
          <div className="d-flex gap-2">
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
            >
              <i
                className={`bi bi-arrow-clockwise me-1 ${
                  isRefreshing ? 'spin' : ''
                }`}
              />

              {isRefreshing ? 'Refreshing...' : 'Refresh'}
            </Button>

            <Button
              variant="outline-secondary"
              size="sm"
              onClick={handleExportCSV}
            >
              <i className="bi bi-download me-1" />
              Export {isPendingTab ? 'Pending' : 'Released'}
            </Button>
          </div>
        }
      />

      {/* ======================================
          KPI CARDS
      ====================================== */}

      <Row className="g-3 mb-4">
        {isPendingTab ? (
          <>
            <Col xs={6} lg={3}>
              <StatsCard
                title="Gross Payout"
                value={formatCurrency(totals.gross)}
                subtitle={`${payments.length} farmers`}
                color="primary"
                icon="bi-cash-stack"
              />
            </Col>

            <Col xs={6} lg={3}>
              <StatsCard
                title="Advances"
                value={formatCurrency(totals.advances)}
                subtitle="Already issued"
                color="warning"
                icon="bi-arrow-down-circle"
              />
            </Col>

            <Col xs={6} lg={3}>
              <StatsCard
                title="Deductions"
                value={formatCurrency(totals.deductions)}
                subtitle="Loans, inputs, fees"
                color="danger"
                icon="bi-dash-circle"
              />
            </Col>

            <Col xs={6} lg={3}>
              <StatsCard
                title="Net Payable"
                value={formatCurrency(totals.net)}
                subtitle={`${totals.pending} pending`}
                color="success"
                icon="bi-wallet2"
              />
            </Col>
          </>
        ) : (
          <>
            <Col xs={6} lg={3}>
              <StatsCard
                title="Total Paid"
                value={formatCurrency(releasedTotals.completedTotal)}
                subtitle={`${
                  released.filter(
                    (p) => p.status === 'Completed'
                  ).length
                } completed`}
                color="success"
                icon="bi-check-circle"
              />
            </Col>

            <Col xs={6} lg={3}>
              <StatsCard
                title="Pending M-Pesa"
                value={formatCurrency(releasedTotals.pendingTotal)}
                subtitle={`${
                  released.filter((p) =>
                    ACTIVE_PAYMENT_STATUSES.includes(p.status)
                  ).length
                } awaiting`}
                color="warning"
                icon="bi-hourglass-split"
              />
            </Col>

            <Col xs={6} lg={3}>
              <StatsCard
                title="Via Bank"
                value={formatCurrency(
                  releasedTotals.byMethod['Bank Transfer'] || 0
                )}
                subtitle="Bank transfers"
                color="primary"
                icon="bi-bank"
              />
            </Col>

            <Col xs={6} lg={3}>
              <StatsCard
                title="Via Cash"
                value={formatCurrency(
                  releasedTotals.byMethod.Cash || 0
                )}
                subtitle="Cash payouts"
                color="warning"
                icon="bi-cash"
              />
            </Col>
          </>
        )}
      </Row>

      {/* ======================================
          MAIN TABS
      ====================================== */}

      <Card className="border-0 shadow-sm">
        <Card.Header className="bg-white border-bottom p-0">
          <Nav variant="tabs" className="payment-tabs flex-grow-1">
            <Nav.Item>
              <Nav.Link
                active={tab === 'pending'}
                onClick={() => setTab('pending')}
              >
                <i className="bi bi-hourglass-split me-2" />
                Pending Release

                {totals.pending > 0 && (
                  <Badge
                    bg="warning"
                    text="dark"
                    className="ms-2 fw-normal"
                  >
                    {totals.pending}
                  </Badge>
                )}
              </Nav.Link>
            </Nav.Item>

            <Nav.Item>
              <Nav.Link
                active={tab === 'released'}
                onClick={() => setTab('released')}
              >
                <i className="bi bi-check2-circle me-2" />
                Payment History

                {released.length > 0 && (
                  <Badge bg="success" className="ms-2 fw-normal">
                    {released.length}
                  </Badge>
                )}
              </Nav.Link>
            </Nav.Item>
          </Nav>
        </Card.Header>

        <Card.Body className="p-0">
          {displayLoading ? (
            <div className="text-center py-5">
              <Spinner animation="border" variant="success" />

              <p className="text-muted mt-3 mb-0 small">
                Loading{' '}
                {isPendingTab
                  ? 'pending payments'
                  : 'payment history'}
                ...
              </p>
            </div>
          ) : error && isPendingTab ? (
            <Alert variant="danger" className="m-3">
              {error}
            </Alert>
          ) : rowsForTable.length === 0 ? (
            <div className="text-center py-5">
              <i
                className={`bi ${
                  isPendingTab ? 'bi-inbox' : 'bi-receipt'
                } text-muted`}
                style={{ fontSize: '2.5rem' }}
              />

              <p className="text-muted mt-3 mb-0 small">
                {isPendingTab
                  ? 'No farmers pending payment for this season.'
                  : 'No payments released yet this season.'}
              </p>
            </div>
          ) : (
            <DataTable
              columns={columns}
              data={rowsForTable}
              searchPlaceholder={
                isPendingTab
                  ? 'Search by farmer, member no, or phone...'
                  : 'Search by farmer, member no, method, or reference...'
              }
              searchKeys={
                isPendingTab
                  ? ['farmerName', 'name', 'memberNo', 'phone']
                  : [
                      'farmerName',
                      'memberNo',
                      'phone',
                      'method',
                      'reference',
                      'status',
                    ]
              }
              itemsPerPage={10}
            />
          )}
        </Card.Body>
      </Card>

      {/* ======================================
          RELEASE PAYMENT MODAL
      ====================================== */}

      <Modal
        show={showModal}
        onHide={closeModal}
        centered
        backdrop="static"
      >
        <Modal.Header closeButton={!releasing}>
          <Modal.Title style={{ fontSize: '1rem' }}>
            Confirm Payment Release
          </Modal.Title>
        </Modal.Header>

        <Modal.Body>
          {selected && (
            <>
              <div
                className="border rounded p-3 mb-3"
                style={{ background: '#fafbfc' }}
              >
                <div className="d-flex justify-content-between py-1">
                  <span className="text-muted small">
                    Farmer
                  </span>

                  <strong className="small">
                    {selected.farmerName || selected.name}
                  </strong>
                </div>

                <div className="d-flex justify-content-between py-1">
                  <span className="text-muted small">
                    Member No.
                  </span>

                  <code>{selected.memberNo}</code>
                </div>

                {selected.phone && (
                  <div className="d-flex justify-content-between py-1">
                    <span className="text-muted small">
                      Phone
                    </span>

                    <span className="small">
                      {selected.phone}
                    </span>
                  </div>
                )}

                <div className="d-flex justify-content-between py-1 border-top mt-2 pt-2">
                  <span className="text-muted small fw-semibold">
                    Net Amount
                  </span>

                  <strong
                    className="text-success"
                    style={{ fontSize: '1.15rem' }}
                  >
                    {formatCurrency(
                      selected.net ?? selected.netPayable
                    )}
                  </strong>
                </div>
              </div>

              <Form.Group className="mb-3">
                <Form.Label className="small fw-semibold text-secondary">
                  Payment Method *
                </Form.Label>

                <Form.Select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  disabled={releasing}
                >
                  {PAYMENT_METHODS.map((paymentMethod) => (
                    <option
                      key={paymentMethod}
                      value={paymentMethod}
                    >
                      {paymentMethod}
                    </option>
                  ))}
                </Form.Select>
              </Form.Group>

              {method !== 'M-Pesa' && (
                <Form.Group>
                  <Form.Label className="small fw-semibold text-secondary">
                    Reference Number *
                  </Form.Label>

                  <Form.Control
                    type="text"
                    placeholder={
                      method === 'Bank Transfer'
                        ? 'e.g., TRF-2026-04812'
                        : 'e.g., Cash voucher #'
                    }
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    disabled={releasing}
                  />
                </Form.Group>
              )}

              {method === 'M-Pesa' ? (
                <Alert
                  variant="warning"
                  className="small border mt-3 mb-0"
                >
                  <i className="bi bi-info-circle me-1" />

                  The cooperative will initiate an{' '}
                  <strong>M-Pesa B2C payout</strong> to the
                  farmer's registered M-Pesa number.

                  The payment will remain{' '}
                  <strong>Pending</strong> until Safaricom
                  confirms the transaction through its callback.

                  <div className="mt-2">
                    <strong>Note:</strong> This is a farmer payout,
                    not an STK Push request.
                  </div>
                </Alert>
              ) : (
                <Alert
                  variant="light"
                  className="small border mt-3 mb-0"
                >
                  <i className="bi bi-info-circle me-1" />

                  This will record a{' '}
                  <strong>Completed Payment</strong> immediately.
                  Verify the transfer or cash handover before
                  confirming.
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
            disabled={releasing}
          >
            Cancel
          </Button>

          <Button
            variant="success"
            size="sm"
            onClick={handleConfirmRelease}
            disabled={releasing}
          >
            {releasing ? (
              <>
                <Spinner
                  as="span"
                  animation="border"
                  size="sm"
                  className="me-2"
                />
                Processing...
              </>
            ) : (
              <>
                <i className="bi bi-check2-circle me-1" />
                Confirm Release
              </>
            )}
          </Button>
        </Modal.Footer>
      </Modal>

      {/* ======================================
          PAYMENT VOUCHER MODAL
      ====================================== */}

      <PaymentVoucherModal
        show={showVoucher}
        onHide={() => setShowVoucher(false)}
        payment={voucherPayment}
      />
    </Container>
  );
};

export default PaymentProcessing;
