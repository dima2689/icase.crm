# Design

Keep the pending UUID until a sale is found or the operator confirms reconciliation. Serialize resolution with create_pos_sale_once using the same lock and registry. A closed key cannot create sales. Preserve existing receipts and handle lost resolution replies idempotently.
