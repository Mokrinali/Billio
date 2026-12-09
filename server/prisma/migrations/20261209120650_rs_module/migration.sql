-- AlterTable
ALTER TABLE "Product" ADD COLUMN "rsUnitId" INTEGER;

-- CreateTable
CREATE TABLE "CustomerAddress" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "customerId" INTEGER NOT NULL,
    "address" TEXT NOT NULL,
    "lastUsedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerAddress_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RsDocument" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "companyId" INTEGER NOT NULL,
    "invoiceId" INTEGER,
    "kind" TEXT NOT NULL,
    "rsId" INTEGER NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "status" INTEGER NOT NULL DEFAULT 0,
    "type" INTEGER NOT NULL,
    "buyerTin" TEXT NOT NULL DEFAULT '',
    "buyerName" TEXT NOT NULL DEFAULT '',
    "amount" INTEGER NOT NULL DEFAULT 0,
    "rate" INTEGER NOT NULL DEFAULT 10000,
    "beginDate" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "RsDocument_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RsDocument_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RsDocumentItem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "documentId" INTEGER NOT NULL,
    "invoiceItemId" INTEGER,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "RsDocumentItem_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "RsDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RsDocumentItem_invoiceItemId_fkey" FOREIGN KEY ("invoiceItemId") REFERENCES "InvoiceItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RsDriver" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "companyId" INTEGER NOT NULL,
    "tin" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "foreign" BOOLEAN NOT NULL DEFAULT false,
    "carNumber" TEXT NOT NULL DEFAULT '',
    "lastUsedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RsDriver_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RsCar" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "companyId" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "lastUsedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RsCar_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- AlterTable
ALTER TABLE "Company" ADD COLUMN "rsUser" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Company" ADD COLUMN "rsPasswordEnc" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Company" ADD COLUMN "rsDeviceCode" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Company" ADD COLUMN "rsServiceUser" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Company" ADD COLUMN "rsServicePasswordEnc" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Company" ADD COLUMN "rsStartAddress" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE UNIQUE INDEX "CustomerAddress_customerId_address_key" ON "CustomerAddress"("customerId", "address");

-- CreateIndex
CREATE INDEX "RsDocument_invoiceId_idx" ON "RsDocument"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "RsDocument_companyId_kind_rsId_key" ON "RsDocument"("companyId", "kind", "rsId");

-- CreateIndex
CREATE INDEX "RsDocumentItem_documentId_idx" ON "RsDocumentItem"("documentId");

-- CreateIndex
CREATE INDEX "RsDocumentItem_invoiceItemId_idx" ON "RsDocumentItem"("invoiceItemId");

-- CreateIndex
CREATE UNIQUE INDEX "RsDriver_companyId_tin_key" ON "RsDriver"("companyId", "tin");

-- CreateIndex
CREATE UNIQUE INDEX "RsCar_companyId_number_key" ON "RsCar"("companyId", "number");
