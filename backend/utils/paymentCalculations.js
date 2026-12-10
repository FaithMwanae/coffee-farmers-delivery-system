export const getCooperativeRates = async (db) => {
  const result = await db.query(
    `SELECT rate_per_kg, cooperative_fee, loan_interest_rate
     FROM settings
     LIMIT 1`
  );
  const row = result.rows[0] || {};

  return {
    ratePerKg: Number(row.rate_per_kg ?? 80),
    cooperativeFee: Math.max(0, Number(row.cooperative_fee ?? 1200)),
    loanInterestRate: Math.max(0, Number(row.loan_interest_rate ?? 5)),
  };
};

export const calculateFarmerPayable = ({
  totalDelivered,
  advances = 0,
  manualDeductions = 0,
  manualCoopFee = 0,
  payments = 0,
  ratePerKg = 80,
  cooperativeFee = 1200,
  loanInterestRate = 5,
}) => {
  const weight = Number(totalDelivered || 0);
  const gross = Number((weight * ratePerKg).toFixed(2));
  const totalAdvances = Number(advances || 0);
  const recordedDeductions = Number(manualDeductions || 0);
  const totalPaid = Number(payments || 0);

  // Only charge the annual cooperative fee when the farmer has deliveries
  // and has not already been charged via a manual deduction entry.
  const autoCoopFee =
    gross > 0 && Number(manualCoopFee || 0) <= 0 ? cooperativeFee : 0;

  const loanInterest =
    totalAdvances > 0 && loanInterestRate > 0
      ? Number(((totalAdvances * loanInterestRate) / 100).toFixed(2))
      : 0;

  const deductions = Number(
    (recordedDeductions + autoCoopFee + loanInterest).toFixed(2)
  );
  const rawNet = Number(
    (gross - totalAdvances - deductions - totalPaid).toFixed(2)
  );

  return {
    gross,
    advances: totalAdvances,
    manualDeductions: recordedDeductions,
    cooperativeFee: autoCoopFee,
    loanInterest,
    deductions,
    payments: totalPaid,
    rawNet,
    net: Math.max(0, rawNet),
  };
};
