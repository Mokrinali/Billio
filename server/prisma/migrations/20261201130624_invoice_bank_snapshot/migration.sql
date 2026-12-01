-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Invoice" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "companyId" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "dueDate" DATETIME,
    "customerId" INTEGER,
    "customerName" TEXT NOT NULL DEFAULT '',
    "customerTaxId" TEXT NOT NULL DEFAULT '',
    "customerAddress" TEXT NOT NULL DEFAULT '',
    "bankAccountId" INTEGER,
    "bankName" TEXT NOT NULL DEFAULT '',
    "bankCode" TEXT NOT NULL DEFAULT '',
    "iban" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT 'GEL',
    "vatMode" TEXT NOT NULL DEFAULT 'INCLUDED',
    "vatRateBp" INTEGER NOT NULL DEFAULT 1800,
    "language" TEXT NOT NULL DEFAULT 'KA',
    "discountType" TEXT,
    "discountValue" INTEGER NOT NULL DEFAULT 0,
    "paymentTerms" TEXT NOT NULL DEFAULT '',
    "deliveryTerms" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "discountTotal" INTEGER NOT NULL DEFAULT 0,
    "netTotal" INTEGER NOT NULL DEFAULT 0,
    "vatTotal" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "sentAt" DATETIME,
    "deletedAt" DATETIME,
    "quoteId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Invoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Invoice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Invoice_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Invoice_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Invoice" ("bankAccountId", "companyId", "createdAt", "currency", "customerAddress", "customerId", "customerName", "customerTaxId", "date", "deletedAt", "deliveryTerms", "discountTotal", "discountType", "discountValue", "dueDate", "id", "language", "netTotal", "note", "number", "paymentTerms", "quoteId", "sentAt", "status", "subtotal", "total", "updatedAt", "vatMode", "vatRateBp", "vatTotal") SELECT "bankAccountId", "companyId", "createdAt", "currency", "customerAddress", "customerId", "customerName", "customerTaxId", "date", "deletedAt", "deliveryTerms", "discountTotal", "discountType", "discountValue", "dueDate", "id", "language", "netTotal", "note", "number", "paymentTerms", "quoteId", "sentAt", "status", "subtotal", "total", "updatedAt", "vatMode", "vatRateBp", "vatTotal" FROM "Invoice";
DROP TABLE "Invoice";
ALTER TABLE "new_Invoice" RENAME TO "Invoice";
CREATE INDEX "Invoice_companyId_date_idx" ON "Invoice"("companyId", "date");
CREATE INDEX "Invoice_companyId_status_idx" ON "Invoice"("companyId", "status");
CREATE INDEX "Invoice_customerId_idx" ON "Invoice"("customerId");
CREATE UNIQUE INDEX "Invoice_companyId_number_key" ON "Invoice"("companyId", "number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
