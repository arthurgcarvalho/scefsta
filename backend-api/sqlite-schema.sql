-- SQLite translation of ../database-files/CreateAIS.sql (same tables and
-- columns). walletId comparisons are case-insensitive, as they are under
-- MySQL's default collation.

CREATE TABLE Users (
    walletId            VARCHAR(42)     NOT NULL COLLATE NOCASE,
    firstName           VARCHAR(50),
    lastName            VARCHAR(50),
    email               VARCHAR(50),
    address             VARCHAR(50)     NOT NULL,
    city                VARCHAR(50)     NOT NULL,
    state               VARCHAR(50)     NOT NULL,
    zipcode             INT             NOT NULL,
    policeDept          VARCHAR(50),
    stationNumber       VARCHAR(50),
    transportCompany    VARCHAR(100),
    licensePlate        VARCHAR(50),
    facilityName        VARCHAR(100),
    initiatorType       TEXT CHECK (initiatorType IN ('emergency', 'private', 'facility')),
    accountType         TEXT NOT NULL CHECK (accountType IN ('admin', 'initiator', 'facility', 'transport', 'interfacility')),
    PRIMARY KEY (walletId)
);

-- The trip record of each tender, keyed by the tender's id in the Auctions
-- contract: the private side of a tender. None of this is written to the
-- blockchain. The tender on chain carries only tripCommitment, a hash of the
-- five fields of the record and tripNonce (see api/tripRecords.js); the
-- record itself exists only in this table. It holds nothing that names the
-- patient.
CREATE TABLE TripRecords (
    tenderId            INTEGER         PRIMARY KEY,    -- the tender's id
    address             VARCHAR(50)     NOT NULL,   -- pick-up address
    city                VARCHAR(50)     NOT NULL,
    state               VARCHAR(50)     NOT NULL,
    zipcode             VARCHAR(10)     NOT NULL,   -- text, exactly as committed to
    levelOfCare         VARCHAR(30)     NOT NULL,   -- text, exactly as committed to
    tripNonce           VARCHAR(66)     NOT NULL,   -- 256-bit nonce, hexadecimal
    tripCommitment      VARCHAR(66)     NOT NULL    -- as stored in the tender
);

-- What a provider needs to open its sealed bids, under the tender's id.
CREATE TABLE Salts (
    saltId      INTEGER         PRIMARY KEY AUTOINCREMENT,
    walletId    VARCHAR(100)    NOT NULL COLLATE NOCASE,
    tenderId    INT             NOT NULL,
    bidId       INT             NOT NULL,
    saltVal     VARCHAR(66)     NOT NULL,   -- 256-bit nonce, hexadecimal
    bidVal      VARCHAR(78)     NOT NULL,   -- bid in wei, decimal
    FOREIGN KEY (walletId) REFERENCES Users(walletId)
);

-- No default users: the Accounts contract registers only its deployer (the
-- superAdmin), which db.js adds as an admin when the database is created.
-- Everyone else is added through the Admin page.
