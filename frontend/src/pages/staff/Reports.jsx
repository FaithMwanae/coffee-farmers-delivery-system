import { useEffect, useState } from 'react';
import { Container, Row, Col, Card, Spinner, Alert, Table, Nav, Form, Button, ButtonGroup } from 'react-bootstrap';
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

// PDF Imports
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend, ArcElement);

const Reports = () => {
  const [summary, setSummary] = useState(null);
  const [charts, setCharts] = useState(null);

  // We will store the RAW deliveries here
  const [allDeliveries, setAllDeliveries] = useState([]);
  // The grouped data for the table
  const [farmerReport, setFarmerReport] = useState([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [chartRange, setChartRange] = useState('monthly');
  const [reportRange, setReportRange] = useState('all');

  const [activeTab, setActiveTab] = useState('overview');

  // ============================================
  // 1. FETCH DATA
  // ============================================
  const loadData = async (cRange = chartRange) => {
    try {
      setLoading(true);

      // Fetch summary, charts, AND raw deliveries (which we know works)
      const [summaryData, chartsData, deliveriesData] = await Promise.all([
        staffApi.getReportSummary(),
        staffApi.getChartData(cRange),
        staffApi.getAllDeliveries().catch(() => []), // Fallback to empty array
      ]);

      setSummary(summaryData);
      setCharts(chartsData);
      setAllDeliveries(deliveriesData);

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

  // ============================================
  // 2. PROCESS DATA LOCALLY (Group & Filter)
  // ============================================
  useEffect(() => {
    if (!allDeliveries || allDeliveries.length === 0) {
      setFarmerReport([]);
      return;
    }

    // Define the cut-off date based on the selected filter
    const now = new Date();
    let cutOffDate = new Date(0); // Epoch start for "All Time"

    if (reportRange === 'daily') {
      cutOffDate = new Date(now.setHours(0, 0, 0, 0));
    } else if (reportRange === 'weekly') {
      cutOffDate = new Date(now.setDate(now.getDate() - 7));
    } else if (reportRange === 'monthly') {
      cutOffDate = new Date(now.setMonth(now.getMonth() - 1));
    } else if (reportRange === 'yearly') {
      cutOffDate = new Date(now.setFullYear(now.getFullYear() - 1));
    }

    // Filter deliveries by date and status
    const filteredDeliveries = allDeliveries.filter(d => {
      const deliveryDate = new Date(d.date);
      return deliveryDate >= cutOffDate && d.status === 'Processed';
    });

    // Group the filtered deliveries by Farmer
    const grouped = filteredDeliveries.reduce((acc, delivery) => {
      const key = delivery.farmerId || delivery.farmerName; // Use ID or Name as key

      if (!acc[key]) {
        acc[key] = {
          memberNo: delivery.memberNo || '—',
          farmerName: delivery.farmerName || 'Unknown',
          phone: delivery.phone || '—',
          totalDeliveries: 0,
          totalWeight: 0,
          lastDeliveryDate: null
        };
      }

      acc[key].totalDeliveries += 1;
      acc[key].totalWeight += Number(delivery.weight || 0);

      // Update last delivery date if this delivery is more recent
      if (!acc[key].lastDeliveryDate || new Date(delivery.date) > new Date(acc[key].lastDeliveryDate)) {
        acc[key].lastDeliveryDate = delivery.date;
      }

      return acc;
    }, {});

    // Convert object back to array and sort by weight
    const sorted = Object.values(grouped).sort((a, b) => b.totalWeight - a.totalWeight);

    // Update state
    setFarmerReport(sorted);

  }, [allDeliveries, reportRange]);


  // ============================================
  // 3. EXPORT FUNCTIONS
  // ============================================

  const exportOverallSummaryPDF = () => {
    try {
      if (!summary) return toast.warning('Data not loaded yet');
      if (!farmerReport || farmerReport.length === 0) return toast.warning('No farmer data available');

      const doc = new jsPDF();

      doc.setFontSize(18);
      doc.text('Kaliluni Factory Co-operative Society', 14, 22);
      doc.setFontSize(14);
      doc.text('Overall Performance Summary', 14, 30);
      doc.setFontSize(10);
      doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 38);
      doc.text(`Reporting Period: ${chartRange.charAt(0).toUpperCase() + chartRange.slice(1)}`, 14, 44);

      doc.setFontSize(12);
      doc.setFont("helvetica", "bold");
      doc.text("Key Performance Indicators", 14, 55);

      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      doc.text(`Total Farmers: ${summary.totalFarmers}`, 14, 63);
      doc.text(`Total Delivered: ${formatWeight(summary.totalWeight)}`, 14, 70);
      doc.text(`Total Transactions: ${summary.totalTransactions}`, 14, 77);

      if (farmerReport.length > 0) {
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text("All Farmers Delivery Summary", 14, 90);

        const tableColumn = ["Member No (ID)", "Farmer Name", "Deliveries", "Total Weight (kg)"];
        const tableRows = farmerReport.map(f => [
          f.memberNo,
          f.farmerName,
          f.totalDeliveries,
          f.totalWeight.toLocaleString()
        ]);

        autoTable(doc, {
          head: [tableColumn],
          body: tableRows,
          startY: 95,
          theme: 'grid',
          styles: { fontSize: 9 },
          headStyles: { fillColor: [25, 135, 84] },
        });
      }

      doc.save(`Overall_Summary_${new Date().toISOString().slice(0,10)}.pdf`);
      toast.success('Overall PDF Downloaded');
    } catch (err) {
      console.error('PDF export error:', err);
      toast.error(`PDF failed: ${err.message}`);
    }
  };

  const exportOverallSummaryExcel = () => {
    try {
      if (!summary) return toast.warning('Data not loaded yet');
      if (!farmerReport || farmerReport.length === 0) return toast.warning('No farmer data available');

      const wb = XLSX.utils.book_new();

      const kpiData = [
        { Metric: "Total Farmers", Value: summary.totalFarmers },
        { Metric: "Total Weight Delivered (kg)", Value: summary.totalWeight },
        { Metric: "Total Transactions", Value: summary.totalTransactions },
        { Metric: "Report Range", Value: chartRange },
      ];
      const wsKpi = XLSX.utils.json_to_sheet(kpiData);
      XLSX.utils.book_append_sheet(wb, wsKpi, "Summary KPIs");

      const allFarmersData = farmerReport.map(f => ({
        'Member No (ID)': f.memberNo,
        'Farmer Name': f.farmerName,
        'Phone': f.phone || '—',
        'Total Deliveries': f.totalDeliveries,
        'Total Weight (kg)': f.totalWeight,
        'Last Delivery': f.lastDeliveryDate ? formatDate(f.lastDeliveryDate) : 'N/A'
      }));

      const wsAll = XLSX.utils.json_to_sheet(allFarmersData);
      XLSX.utils.book_append_sheet(wb, wsAll, "All Farmers");

      XLSX.writeFile(wb, `Overall_Summary_${new Date().toISOString().slice(0,10)}.xlsx`);
      toast.success('Overall Excel Downloaded');
    } catch (err) {
      console.error('Excel export error:', err);
      toast.error(`Excel failed: ${err.message}`);
    }
  };

  const exportFarmerReportPDF = () => {
    try {
      if (farmerReport.length === 0) return toast.warning('No data to export');

      const doc = new jsPDF();
      doc.setFontSize(18);
      doc.text('Kaliluni Factory Co-operative Society', 14, 22);
      doc.setFontSize(12);
      doc.text('Delivery Report By Farmer', 14, 30);
      doc.setFontSize(10);
      doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 38);
      doc.text(`Filter Applied: ${reportRange.toUpperCase()}`, 14, 44);

      const tableColumn = ["Member No", "Farmer Name", "Phone", "Deliveries", "Total Weight (kg)", "Last Delivery"];
      const tableRows = farmerReport.map(f => [
        f.memberNo,
        f.farmerName,
        f.phone || '—',
        f.totalDeliveries,
        f.totalWeight.toLocaleString(),
        f.lastDeliveryDate ? formatDate(f.lastDeliveryDate) : '—'
      ]);

      autoTable(doc, {
        head: [tableColumn],
        body: tableRows,
        startY: 50,
        theme: 'grid',
        styles: { fontSize: 9 },
        headStyles: { fillColor: [25, 135, 84] },
      });

      doc.save(`Farmer_Delivery_Report_${reportRange}_${new Date().toISOString().slice(0,10)}.pdf`);
      toast.success('Farmer PDF Downloaded');
    } catch (err) {
      console.error('PDF export error:', err);
      toast.error(`PDF failed: ${err.message}`);
    }
  };

  const exportFarmerReportExcel = () => {
    try {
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
      XLSX.utils.book_append_sheet(wb, ws, `Delivery_${reportRange}`);
      XLSX.writeFile(wb, `Farmer_Delivery_Report_${reportRange}_${new Date().toISOString().slice(0,10)}.xlsx`);
      toast.success('Farmer Excel Downloaded');
    } catch (err) {
      console.error('Excel export error:', err);
      toast.error(`Excel failed: ${err.message}`);
    }
  };


  // ============================================
  // RENDER HELPERS
  // ============================================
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
          <div className="d-flex justify-content-end mb-3 gap-2">
            <ButtonGroup size="sm">
              <Button variant="outline-danger" onClick={exportOverallSummaryPDF}>
                <i className="bi bi-file-earmark-pdf me-1"></i> Download Summary PDF
              </Button>
              <Button variant="outline-success" onClick={exportOverallSummaryExcel}>
                <i className="bi bi-file-earmark-excel me-1"></i> Download Summary Excel
              </Button>
            </ButtonGroup>
          </div>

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
          <Card.Header className="bg-white border-bottom pt-3 pb-3 d-flex flex-wrap gap-3 justify-content-between align-items-center">
            <div className="d-flex align-items-center gap-3">
              <h6 className="mb-0 fw-bold">Delivery Report per Farmer</h6>
              <Form.Select
                value={reportRange}
                onChange={(e) => setReportRange(e.target.value)}
                size="sm"
                style={{ width: '150px' }}
              >
                <option value="all">All Time</option>
                <option value="daily">Today (Daily)</option>
                <option value="weekly">This Week</option>
                <option value="monthly">This Month</option>
                <option value="yearly">This Year</option>
              </Form.Select>
            </div>

            <ButtonGroup size="sm">
              <Button variant="outline-danger" onClick={exportFarmerReportPDF}>
                <i className="bi bi-file-earmark-pdf me-1"></i> PDF
              </Button>
              <Button variant="outline-success" onClick={exportFarmerReportExcel}>
                <i className="bi bi-file-earmark-excel me-1"></i> Excel
              </Button>
            </ButtonGroup>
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
                {farmerReport.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="text-center py-4 text-muted">
                      No deliveries found for the selected period ({reportRange}).
                    </td>
                  </tr>
                ) : (
                  farmerReport.map((f, index) => (
                    <tr key={index}>
                      <td><code>{f.memberNo}</code></td>
                      <td className="fw-semibold">{f.farmerName}</td>
                      <td>{f.phone || '—'}</td>
                      <td className="text-center">{f.totalDeliveries}</td>
                      <td className="text-end fw-bold text-success">{formatWeight(f.totalWeight)}</td>
                      <td>{f.lastDeliveryDate ? formatDate(f.lastDeliveryDate) : '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </Table>
          </Card.Body>
        </Card>
      )}
    </Container>
  );
};

export default Reports;