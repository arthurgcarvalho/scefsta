import React from "react";
import styles from "../../styles/TenderForm.module.css";
import PropTypes from "prop-types";
import { Typography, Tab, Tabs, Box } from "@mui/material";
import { FormLevelOfCare } from "./FormLevelOfCare";
import { FormFacility } from "./FormFacility";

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

/**
 * The trip details of a tender: the level of care it requires and how the
 * delivery is scheduled, either within a number of minutes after the auction
 * or by an appointment time at one facility. Nothing about the patient's
 * condition is asked for.
 */
export const FormPrivate = (props) => {
  return (
    <div>
      <h2 className={styles.headingText}>Trip Details</h2>
      <FormLevelOfCare
        levelOfCare={props.levelOfCare}
        handleChangeLevelOfCare={props.handleChangeLevelOfCare}
      />
      <Box>
        <Tabs
          value={props.value}
          onChange={props.handleChange}
          aria-label="how the delivery is scheduled"
        >
          <Tab
            label="Delivery Window"
            className={styles.tabText}
            {...a11yProps(0)}
          />
          <Tab
            label="Appointment Details"
            className={styles.tabText}
            {...a11yProps(1)}
          />
        </Tabs>
        <TabPanel value={props.value} index={0}>
          The provider has the delivery time entered below, counted from the
          end of the reveal period, to bring the patient to one of the allowed
          facilities.
        </TabPanel>
        <TabPanel value={props.value} index={1}>
          <FormFacility
            allowedHospitals={props.allowedHospitals}
            selectedData={props.selectedData}
          />
        </TabPanel>
      </Box>
    </div>
  );
};
