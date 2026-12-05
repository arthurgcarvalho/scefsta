// Database constansts, used in queries with the database
// table names
exports.Users = "Users";
exports.TripRecords = "TripRecords";
exports.Salts = "Salts";

// user table variables
exports.walletId = "walletId";
exports.firstName = "firstName";
exports.lastName = "lastName";
exports.email = "email";
exports.ipAddress = "ipAddress";
exports.username = "username";
exports.address = "address";
exports.city = "city";
exports.state = "state";
exports.zipcode = "zipcode";
exports.policeDept = "policeDept";
exports.station = "stationNumber";
exports.hospitalSystem = "facilityName";
exports.licensePlate = "licensePlate";
exports.initiatorType = "initiatorType";
exports.accountType = "accountType";
exports.transportCompany = "transportCompany";

// trip record table variables (with address, city, state, zipcode above)
exports.tenderId = "tenderId";
exports.levelOfCare = "levelOfCare";
exports.tripNonce = "tripNonce";
exports.tripCommitment = "tripCommitment";

// salt table variables
exports.saltId = "saltId";
exports.saltVal = "saltVal";
exports.bidId = "bidId";
exports.bidVal = "bidVal";
