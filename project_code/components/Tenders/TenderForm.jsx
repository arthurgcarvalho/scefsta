import React from "react";
import { useContractFunction, transactionErrored } from "@usedapp/core";
import { useState, useEffect } from "react";
import LocalPoliceIcon from "@mui/icons-material/LocalPolice";
import styles from "../../styles/TenderForm.module.css";
import {
  Typography,
  TextField,
  Button,
  ButtonGroup,
  Divider,
} from "@mui/material";
import { CircularProgress } from "@mui/material";
import Box from "@mui/material/Box";
import Alert from "@mui/material/Alert";
import { AUCTION_INSTANCE } from "../../pages/_app";
import * as Constants from "../../constants";
import FormAddress from "../FormComponents/FormAddress";
import stylesP from "../../styles/Popup.module.css";
import { AllowedHospitals } from "./AllowedHospitals";
import Popup from "../Popup/Popup";
import { FormPrivate } from "../FormComponents/FormPrivate";
import { providers } from "ethers";
import {
  LEVELS_OF_CARE,
  newTripNonce,
  tripCommitmentOf,
  storeTripRecord,
} from "../../tripRecord";
import { DateTimePicker } from "@mui/x-date-pickers";
import PropTypes from "prop-types";
import dayjs from "dayjs";

function TabPanel(props) {
  const { children, value, index, ...other } = props;

  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`simple-tabpanel-${index}`}
      aria-labelledby={`simple-tab-${index}`}
      {...other}
    >
      {value === index && (
        <Box sx={{ p: 3 }}>
          <Typography>{children}</Typography>
        </Box>
      )}
    </div>
  );
}

TabPanel.propTypes = {
  children: PropTypes.node,
  index: PropTypes.number.isRequired,
  value: PropTypes.number.isRequired,
};

function a11yProps(index) {
  return {
    id: `simple-tab-${index}`,
    "aria-controls": `simple-tabpanel-${index}`,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The form a transportation hirer posts a tender with.
 *
 * The pick-up address is the tender's trip record and stays off the
 * blockchain: the form sends the contract the level of care and a commitment
 * (a hash of the address and a random nonce, computed in this browser), and
 * stores the address and the nonce in the backend database under the id of
 * the new tender.
 */
export default function TenderForm(props) {
  const [levelOfCare, setLevelOfCare] = useState("");
  // the record of the tender being posted: { place, levelOfCare, nonce, commitment }
  const [trip, setTrip] = useState();
  const [finalizing, setFinalizing] = useState(false);
  const [tenderAmt, setTenderAmt] = useState();
  const [auctionLength, setAuctionLength] = useState();
  const [revealLength, setRevealLength] = useState();
  const [deliveryTime, setDeliveryTime] = useState();
  const [location, setLocation] = useState("");
  const [stateIn, setStateIn] = useState("");
  const [city, setCity] = useState("");
  const [zipcode, setZipcode] = useState("");
  const [isAuctionValid, setIsAuctionValid] = useState(true);
  const [isRevealValid, setIsRevealValid] = useState(true);
  const [isDeliveryValid, setIsDeliveryValid] = useState(true);
  const [isPaymentValid, setIsPaymentValid] = useState(true);

  const [allowedHospPopup, setAllowedHospPopup] = useState(false);
  const [allowedHospitals, setAllowedHospitals] = useState([]);
  const [confirmDisabled, setConfirmDisabled] = useState(true);
  const [selectedData, setSelectedData] = useState({});

  const [dateTime, setDateTime] = useState(dayjs("2022-04-17T15:30"));
  const [dateTimeIsValid, setDateTimeIsValid] = useState(false);
  const [loading, setLoading] = useState(true);
  const [timeFieldHidden, setTimeFieldHidden] = useState(false);

  const [type, setType] = useState(null);

  const [value, setValue] = useState(0);

  const handleChange = (event, newValue) => {
    if (newValue === 0) {
      setDateTimeIsValid(false);
      setTimeFieldHidden(true);
    } else if (newValue === 1) {
      setDeliveryTime();
      setTimeFieldHidden(false);
    }
    setValue(newValue);
  };

  // Obtaining React Hooks from postTender smart contract function
  const {
    state,
    send: send1,
    events,
  } = useContractFunction(AUCTION_INSTANCE, "postTender");

  const fetchType = async () => {
    try {
      const URL = `${Constants.getPolice}?walletId='${props.account}'`;
      const response = await fetch(URL, {
        headers: Constants.HEADERS,
      });
      const json = await response.json();
      console.log(json);
      setType(json[0].initiatorType);
      if (json[0].initiatorType === "facility") {
        setValue(1);
      }
      setLoading(false);
    } catch (error) {
      console.error("Error fetching data: ", error);
    }
  };

  const handleChangeLevelOfCare = (event) => {
    setLevelOfCare(event.target.value);
  };

  const verifyNumber = (number) => {
    const regex = /^[0-9\b]+$/;
    return regex.test(number);
  };

  const handleAddFormData = (event) => {
    const fieldName = event.target.name;
    const fieldValue = event.target.value;

    if (fieldName === "address") {
      setLocation(fieldValue);
    } else if (fieldName === "city") {
      setCity(fieldValue);
    } else if (fieldName === "state") {
      setStateIn(fieldValue);
    } else if (fieldName === "zipcode") {
      setZipcode(fieldValue);
    } else if (fieldName === "auction") {
      setIsAuctionValid(verifyNumber(fieldValue));
      setAuctionLength(fieldValue);
    } else if (fieldName === "delivery") {
      setIsDeliveryValid(verifyNumber(fieldValue));
      setDeliveryTime(fieldValue);
    } else if (fieldName === "payment") {
      setIsPaymentValid(verifyNumber(fieldValue));
      setTenderAmt(fieldValue);
    } else if (fieldName === "reveal") {
      setIsRevealValid(verifyNumber(fieldValue));
      setRevealLength(fieldValue);
    }
  };

  const handleSetAllowedHospitals = (event) => {
    event.preventDefault();
    setAllowedHospPopup(true);
  };

  const handleDateTime = (newDateTime) => {
    setDateTime(newDateTime);
    const currentDateTime = dayjs();
    const minuteDifference = newDateTime.diff(currentDateTime, "minute");
    setDeliveryTime(minuteDifference);
    setDateTimeIsValid(true);
  };

  // auctionLength - how long in minutes the ambulnaces have to bid in the auction
  // revealLength - how long in minutes they then have to reveal their bids
  // levelOfCare - the level of care the trip requires, and
  // location - the pick-up address: committed to, never sent to the contract
  // allowed hospitals - hospitals that are near enough to service patient(s)
  const confirm = async (event) => {
    event.preventDefault();
    //create tender for blockchain
    if (!dateTimeIsValid && !deliveryTime) {
      alert(
        "Please select the date and time of delivery, or specify a delivery time in minutes"
      );
      return;
    }

    if (dateTimeIsValid && allowedHospitals.length !== 1) {
      alert("You can only have one selected facility");
      return;
    }

    let auctionSec = auctionLength * 60;
    let revealSec = revealLength * 60;
    let deliverySec = deliveryTime * 60;

    if (!(auctionSec > 0) || !(revealSec > 0)) {
      alert("The auction length and the reveal period must be at least 1 minute");
      return;
    }

    if (levelOfCare === "") {
      alert("Please select the level of care the trip requires");
      return;
    }
    const place = {
      address: location.trim(),
      city: city.trim(),
      state: stateIn,
      zipcode: zipcode.trim(),
    };
    if (!place.address || !place.city || !place.state || !place.zipcode) {
      alert("Please enter the pick-up address");
      return;
    }

    // if the selection is date time perform check, if not run smart contract call
    if (dateTimeIsValid) {
      // the contract counts the delivery time from the end of the reveal period
      let inputDeliveryTime = deliverySec - auctionSec - revealSec;

      if (inputDeliveryTime <= 600) {
        alert("Delivery time is not far enough from the end auction date");
        return;
      }

      deliverySec = inputDeliveryTime;
    }

    // Seal the trip record: the pick-up address and the level of care. The
    // contract gets the commitment and nothing else of it; the record and
    // the nonce never leave this page until they are stored in the backend
    // database (finalizeTransaction).
    const record = { ...place, levelOfCare: LEVELS_OF_CARE[levelOfCare] };
    const nonce = newTripNonce();
    const commitment = tripCommitmentOf(record, nonce);
    setTrip({ record, nonce, commitment });
    send1(
      auctionSec,
      revealSec,
      deliverySec,
      commitment,
      allowedHospitals,
      { value: tenderAmt }
    );
  };

  // the id the contract gave the tender, found by its commitment (the newest
  // first; the node may need a moment to show a tender that was just mined)
  const findTenderId = async () => {
    const provider = new providers.Web3Provider(window.ethereum);
    for (let attempt = 0; attempt < 10; attempt++) {
      const tenders = await AUCTION_INSTANCE.connect(provider).getAllTenders();
      for (let i = tenders.length - 1; i >= 0; i--) {
        if (
          tenders[i].details.tripCommitment.toLowerCase() ===
          trip.commitment.toLowerCase()
        ) {
          return tenders[i].tenderId.toNumber();
        }
      }
      await sleep(3000);
    }
    return undefined;
  };

  // stores the trip record in the backend database, under the tender's id
  const finalizeTransaction = async () => {
    setFinalizing(true);
    const tenderId = await findTenderId();
    if (tenderId === undefined) {
      setFinalizing(false);
      alert("The new tender is not visible on the network yet, please try again");
      return;
    }
    // the backend takes the record only from the account that posted the
    // tender, and only if it opens the commitment the tender carries
    const stored = await storeTripRecord(sessionStorage.getItem("accountId"), {
      tenderId: tenderId,
      ...trip.record,
      tripNonce: trip.nonce,
    });
    setFinalizing(false);
    if (stored) {
      props.setTrigger(false);
    } else {
      alert(`Error adding the trip record to the DB, contact the SuperAdmin`);
    }
  };

  useEffect(() => {
    fetchType();
    const currentDate = new Date();
    const options = { timeZone: "America/New_York", hour12: false };
    const formattedDate = currentDate
      .toLocaleString("en-US", options)
      .replace(",", "");
    setDateTime(dayjs(formattedDate));
  }, []);

  useEffect(() => {
    if (allowedHospitals.length > 0) {
      setConfirmDisabled(false);
    } else {
      setConfirmDisabled(true);
    }
  }, [allowedHospitals]);

  // const Amount = () => {
  //   return (
     
  //   );
  // };

  // the same trip details for every kind of hirer
  const FormInput = () => {
    return (
      <FormPrivate
        levelOfCare={levelOfCare}
        handleChangeLevelOfCare={handleChangeLevelOfCare}
        allowedHospitals={allowedHospitals}
        selectedData={selectedData}
        handleChange={handleChange}
        value={value}
      />
    );
  };

  if (loading) {
    return <div>Loading...</div>;
  } else {
    return (
      <div className={styles.containerForm}>
        <div style={{ display: "flex" }}>
          <LocalPoliceIcon style={{ fontSize: "2.6rem" }} />
          <Typography
            variant="h4"
            component="div"
            gutterBottom
            className={styles.heading}
          >
            {Constants.POLICE} Tender Form
          </Typography>
        </div>
        <form
          className={styles.tenderForm}
          onSubmit={handleSetAllowedHospitals}
        >
          <h2 className={styles.headingText}>Pick-up Location</h2>
          <FormAddress handleAddFormData={handleAddFormData} />
          <Alert severity="info" style={{ marginTop: ".5rem" }}>
            The pick-up address and the level of care are not written to the
            blockchain. They are stored in this application&apos;s database,
            which shows them to the registered providers that can bid on the
            tender; the tender carries only a commitment (a hash) to them.
          </Alert>
          <ButtonGroup variant="contained" aria-label="outlined button group">
            <Button
              style={{ marginTop: ".25rem" }}
              color="success"
              type="submit"
            >
              Set Allowed {Constants.HOSPITAL}
            </Button>
          </ButtonGroup>
        </form>
        <br />
        <form className={styles.tenderForm} onSubmit={confirm}>
          <FormInput />
          <h2 className={styles.headingText}>Auction Information</h2>
          <div style={{ display: "flex", justifyContent: "space-around" }}>
            <div className={styles.dropdownDiv}>
              <TextField
                type="text"
                name="payment"
                label="Payment Amount (WEI)"
                variant="standard"
                className={stylesP.formInput}
                required
                value={tenderAmt}
                onChange={handleAddFormData}
                error={!isPaymentValid}
                helperText={
                  !isPaymentValid && "Please enter a valid amount in WEI"
                }
              />
            </div>
            <div className={styles.dropdownDiv}>
              <TextField
                type="text"
                name="auction"
                label="Auction Length (Minutes)"
                variant="standard"
                placeholder="5"
                className={stylesP.formInput}
                required
                value={auctionLength}
                onChange={handleAddFormData}
                error={!isAuctionValid}
                helperText={
                  !isAuctionValid &&
                  "Please enter a valid time length in minutes"
                }
              />
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "space-around" }}>
            <div className={styles.dropdownDiv}>
              <TextField
                type="text"
                name="reveal"
                label="Reveal Period (Minutes)"
                variant="standard"
                placeholder="5"
                className={stylesP.formInput}
                required
                value={revealLength}
                onChange={handleAddFormData}
                error={!isRevealValid}
                helperText={
                  !isRevealValid &&
                  "Please enter a valid time length in minutes"
                }
              />
            </div>
            {value === 0 ? (
              <div className={styles.dropdownDiv}>
                <TextField
                  type="text"
                  name="delivery"
                  label="Delivery Time (min)"
                  variant="standard"
                  placeholder="30"
                  className={stylesP.formInput}
                  required={value === 0}
                  value={deliveryTime}
                  onChange={handleAddFormData}
                  error={!isDeliveryValid}
                  helperText={
                    !isDeliveryValid &&
                    "Please enter a valid time length in minutes"
                  }
                />
              </div>
            ) : (
              <DateTimePicker
                className={styles.dateTimeFacility}
                value={dateTime}
                onChange={(newValue) => handleDateTime(newValue)}
              />
            )}
          </div>
          <div className={styles.buttonGroup}>
            <ButtonGroup variant="contained" aria-label="outlined button group">
              <Button disabled={confirmDisabled} color="success" type="submit">
                Post Tender
              </Button>
            </ButtonGroup>
          </div>
        </form>
        <Divider variant="middle" className={styles.divider} />
        {(function () {
          if (allowedHospPopup) {
            return (
              <div>
                <Popup
                  trigger={allowedHospPopup}
                  setTrigger={setAllowedHospPopup}
                  style={{ width: "45%" }}
                >
                  <AllowedHospitals
                    address={location}
                    city={city}
                    state={stateIn}
                    zipcode={zipcode}
                    setAllowedHospitals={setAllowedHospitals}
                    trigger={allowedHospPopup}
                    setTrigger={setAllowedHospPopup}
                    setSelectedData={setSelectedData}
                  />
                </Popup>
              </div>
            );
          }
          if (state.status === "Mining") {
            return (
              <div>
                <Alert severity="warning">
                  Waiting for tender to be posted
                </Alert>
                <Box sx={{ display: "flex" }}>
                  <CircularProgress />
                </Box>
              </div>
            );
          }
          if (transactionErrored(state)) {
            return (
              <div>
                <Alert severity="error">
                  Transaction failed: {state.errorMessage}
                </Alert>
              </div>
            );
          }
          if (state.status === "Success" && events != undefined) {
            return (
              <div>
                <Alert severity="success">
                  Your transaction was successful! Please click the button to
                  finalize the transaction.
                </Alert>
                <Button
                  color="success"
                  onClick={finalizeTransaction}
                  disabled={finalizing}
                >
                  Finalize and Exit
                </Button>
              </div>
            );
          }
        })()}
      </div>
    );
  }
}
