import { useEffect, useState } from 'react';
import { Container, Row, Col, Card, Spinner, Alert, Table, Badge, Nav, Form, Button } from 'react-bootstrap';
import { staffApi } from '../../api/staffApi';
import { formatCurrency, formatWeight, formatDate } from '../../utils/formatters';
import PageHeader from '../../components/common/PageHeader';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  Chart as ChartJS, CategoryScale, LinearScale, BarElement,
  Title, Tooltip, Legend, ArcElement,
} from 'chart.js';
import * as XLSX from 'xlsx';
import { toast } from 'react-toastify';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend, ArcElement);

const Reports = () => {
  const [summary, setSummary] = useState(null);
  const [charts, setCharts] = useState(null);
  const [farmerReport, setFarmerReport] = useState([]);
  
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [chartRange, setChartRange] = useState('weekly');
  const [activeTab, setActiveTab] = useState('overview');

  const loadData = async (range = chartRange) => {
    try {
      setLoading(true);
      const [summaryData, chartsData, farmerData] = await Promise.all([
        staffApi.getReportSummary(),
        staffApi.getChartData(range),
        staffApi.getDeliveryReportByFarmer().catch(() => []),
      ]);
      setSummary(summaryData);
      setCharts(chartsData);
      setFarmerReport(farmerData);
    } catch (err) {
      console.error(err);
      setError('Failed to load report data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(chartRange);
  }, [chartRange]);

  const exportFarmerReport = () => {
    if (farmerReport.length === 0) return toast.warning('No data to export');

    const dataToExport = farmerReport.map(f => ({
      'Member No': f.memberNo,
      'Farmer Name': f.farmerName,
      'Phone': f.phone,
      'Total Deliveries': f.totalDeliveries,
      'Total Weight (kg)': f.totalWeight,
      'Last Delivery': f.lastDeliveryDate ? formatDate(f.lastDeliveryDate) : 'N/A',
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Delivery By Farmer');
    XLSX.writeFile(wb, `Delivery_Report_${new Date().toISOString().slice(0,10)}.xlsx`);
    toast.success('Report downloaded');
  };

  if (loading && !summary) {
    return (
      <div className="d-flex justify-content-center align-items-center" style={{ minHeight: '60vh' }}>
        <div className="text-center">
          <Spinner animation="border" variant="success" />
          <p className="text-muted mt-3 small">Generating reports...</p>
        </div>
      </div>
    );
  }

  if (error) return <Alert variant="danger">{error}</Alert>;

  // Chart Configuration
  const barData = {
    labels: charts?.labels || [],
    datasets: [
      {
        label: 'Weight Delivered (kg)',
        data: charts?.values || [],
        backgroundColor: 'rgba(25, 135, 84, 0.8)',
        borderRadius: 6,
      },
    ],
  };

  const barOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: { y: { beginAtZero: true } },
  };

  const doughnutData = {
    labels: charts?.topFarmers?.map((f) => f.name) || [],
    datasets: [
      {
        data: charts?.topFarmers?.map((f) => f.weight) || [],
        backgroundColor: ['#198754', '#0dcaf0', '#ffc107', '#0d6efd', '#dc3545'],
        borderWidth: 2,
        borderColor: '#ffffff',
      },
    ],
  };

  return (
    <Container fluid className="px-0">
      <PageHeader title="Reports & Analytics" subtitle="Overview of cooperative performance" />

      {/* TABS */}
      <Nav variant="tabs" className="mb-4">
        <Nav.Item>
          <Nav.Link active={activeTab === 'overview'} onClick={() => setActiveTab('overview')}>
            <i className="bi bi-bar-chart-fill me-2"></i>Performance Overview
          </Nav.Link>
        </Nav.Item>
        <Nav.Item>
          <Nav.Link active={activeTab === 'farmers'} onClick={() => setActiveTab('farmers')}>
            <i className="bi bi-people-fill me-2"></i>Delivery By Farmer
          </Nav.Link>
        </Nav.Item>
      </Nav>

      {/* ==================== OVERVIEW TAB ==================== */}
      {activeTab === 'overview' && (
        <>
          {/* KPI Cards */}
          <Row className="g-3 mb-4">
            <Col xs={12} md={4}>
              <Card className="border-0 shadow-sm border-start border-4 border-primary">
                <Card.Body>
                  <div className="text-muted small fw-bold text-uppercase mb-1">Total Farmers</div>
                  <h3 className="mb-0 fw-bold">{summary?.totalFarmers || 0}</h3>
                </Card.Body>
              </Card>
            </Col>
            <Col xs={12} md={4}>
              <Card className="border-0 shadow-sm border-start border-4 border-success">
                <Card.Body>
                  <div className="text-muted small fw-bold text-uppercase mb-1">Total Delivered</div>
                  <h3 className="mb-0 fw-bold">{formatWeight(summary?.totalWeight || 0)}</h3>
                </Card.Body>
              </Card>
            </Col>
            <Col xs={12} md={4}>
              <Card className="border-0 shadow-sm border-start border-4 border-warning">
                <Card.Body>
                  <div className="text-muted small fw-bold text-uppercase mb-1">Total Transactions</div>
                  <h3 className="mb-0 fw-bold">{summary?.totalTransactions || 0}</h3>
                </Card.Body>
              </Card>
            </Col>
          </Row>

          {/* Charts Section */}
          <Row className="g-3 mb-4">
            <Col lg={8}>
              <Card className="border-0 shadow-sm h-100">
                <Card.Header className="bg-white border-bottom pt-3 pb-3 d-flex justify-content-between align-items-center">
                  <h6 className="mb-0 fw-bold">Delivery Intake</h6>
                  <Form.Select 
                    value={chartRange} 
                    onChange={(e) => setChartRange(e.target.value)}
                    size="sm"
                    style={{ width: '150px' }}
                  >
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                    <option value="season">Whole Season</option>
                  </Form.Select>
                </Card.Header>
                <Card.Body>
                  <div style={{ height: '320px' }}>
                    <Bar data={barData} options={barOptions} />
                  </div>
                </Card.Body>
              </Card>
            </Col>

            <Col lg={4}>
              <Card className="border-0 shadow-sm h-100">
                <Card.Header className="bg-white border-bottom pt-3 pb-3">
                  <h6 className="mb-0 fw-bold">Top 5 Farmers</h6>
                </Card.Header>
                <Card.Body className="d-flex justify-content-center align-items-center">
                  <div style={{ height: '320px', width: '100%' }}>
                    <Doughnut data={doughnutData} options={{ maintainAspectRatio: false, cutout: '70%' }} />
                  </div>
                </Card.Body>
              </Card>
            </Col>
          </Row>
        </>
      )}

      {/* ==================== FARMER REPORT TAB ==================== */}
      {activeTab === 'farmers' && (
        <Card className="border-0 shadow-sm">
          <Card.Header className="bg-white border-bottom pt-3 pb-3 d-flex justify-content-between align-items-center">
            <h6 className="mb-0 fw-bold">Delivery Report per Farmer</h6>
            <Button variant="outline-success" size="sm" onClick={exportFarmerReport}>
              <i className="bi bi-file-earmark-excel me-1"></i> Export Excel
            </Button>
          </Card.Header>
          <Card.Body className="p-0">
            <Table hover responsive className="align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>Member No</th>
                  <th>Farmer</th>
                  <th>Phone</th>
                  <th className="text-center">Deliveries</th>
                  <th className="text-end">Total Weight</th>
                  <th>Last Delivery</th>
                </tr>
              </thead>
              <tbody>
                {farmerReport.map((f, index) => (
                  <tr key={index}>
                    <td><code>{f.memberNo}</code></td>
                    <td className="fw-semibold">{f.farmerName}</td>
                    <td>{f.phone || '—'}</td>
                    <td className="text-center">{f.totalDeliveries}</td>
                    <td className="text-end fw-bold text-success">{formatWeight(f.totalWeight)}</td>
                    <td>{f.lastDeliveryDate ? formatDate(f.lastDeliveryDate) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card.Body>
        </Card>
      )}
    </Container>
  );
};

export default Reports;