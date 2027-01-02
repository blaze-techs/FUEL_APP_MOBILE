/** The fuel statement as it is saved. Without imports: the server reads it too. */
export interface DeliveryColumn {
  key: string;
  label: string;
  editable: boolean;
}

export interface DeliveryRow {
  [key: string]: string | number;
  date: string;
  reg: string;
  fuel: string;
  litres: number;
  amount: number;
  name: string;
  debt: number;
}

export interface DeliveryData {
  columns: DeliveryColumn[];
  rows: DeliveryRow[];
  totals: {
    totalSupplied: number;
    totalPayments: number;
    balanceDue: number;
  };
}
