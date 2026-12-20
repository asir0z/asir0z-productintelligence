export function validateOperationalSalesObservation(observation) {
  if (!observation || typeof observation !== 'object') {
    throw new Error('OperationalSalesObservation must be an object');
  }
  if (!observation.periodStart || !observation.periodEnd) {
    throw new Error('OperationalSalesObservation must define periodStart and periodEnd');
  }
  if (new Date(observation.periodStart) >= new Date(observation.periodEnd)) {
    throw new Error('OperationalSalesObservation periodStart must strictly precede periodEnd');
  }
  if (observation.unitsSold !== undefined && (typeof observation.unitsSold !== 'number' || observation.unitsSold < 0)) {
    throw new Error('OperationalSalesObservation unitsSold must be a non-negative number if present');
  }
  if (observation.grossRevenue !== undefined) {
    if (typeof observation.grossRevenue !== 'object') throw new Error('grossRevenue must be an object');
    if (typeof observation.grossRevenue.amount !== 'number') throw new Error('grossRevenue amount must be a number');
    if (typeof observation.grossRevenue.currency !== 'string') throw new Error('grossRevenue currency must be a string');
  }
  if (observation.returnUnits !== undefined && (typeof observation.returnUnits !== 'number' || observation.returnUnits < 0)) {
    throw new Error('OperationalSalesObservation returnUnits must be a non-negative number if present');
  }
}
