-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Quote" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "companyId" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "validUntil" DATETIME,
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
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "discountTotal" INTEGER NOT NULL DEFAULT 0,
    "netTotal" INTEGER NOT NULL DEFAULT 0,
    "vatTotal" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Quote_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Quote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Quote_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Quote" ("bankAccountId", "companyId", "createdAt", "currency", "customerAddress", "customerId", "customerName", "customerTaxId", "date", "deletedAt", "deliveryTerms", "discountTotal", "discountType", "discountValue", "id", "language", "netTotal", "note", "number", "paymentTerms", "subtotal", "total", "updatedAt", "validUntil", "vatMode", "vatRateBp", "vatTotal") SELECT "bankAccountId", "companyId", "createdAt", "currency", "customerAddress", "customerId", "customerName", "customerTaxId", "date", "deletedAt", "deliveryTerms", "discountTotal", "discountType", "discountValue", "id", "language", "netTotal", "note", "number", "paymentTerms", "subtotal", "total", "updatedAt", "validUntil", "vatMode", "vatRateBp", "vatTotal" FROM "Quote";
DROP TABLE "Quote";
ALTER TABLE "new_Quote" RENAME TO "Quote";
CREATE INDEX "Quote_companyId_date_idx" ON "Quote"("companyId", "date");
CREATE UNIQUE INDEX "Quote_companyId_number_key" ON "Quote"("companyId", "number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
