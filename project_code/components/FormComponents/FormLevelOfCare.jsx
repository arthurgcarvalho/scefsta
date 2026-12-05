import React from "react";
import styles from "../../styles/TenderForm.module.css";
import { Select, MenuItem, InputLabel } from "@mui/material";
import { LEVELS_OF_CARE } from "../../tripRecord";

/**
 * The level of care a trip requires: the vehicle and crew, not the patient's
 * condition. It is the only thing about the trip itself that the tender puts
 * on the blockchain in the clear, so it is a fixed list and not free text.
 * The value is the position in the contract's LevelOfCare list.
 */
export const FormLevelOfCare = ({ levelOfCare, handleChangeLevelOfCare }) => {
  return (
    <div className={styles.incidentDiv}>
      <div className={styles.severityDiv}>
        <InputLabel id="levelOfCare">Level of Care</InputLabel>
        <Select
          labelId="levelOfCare"
          id={styles.severity}
          value={levelOfCare}
          label="Level of Care"
          required
          onChange={handleChangeLevelOfCare}
        >
          {LEVELS_OF_CARE.map((name, index) => (
            <MenuItem key={name} value={index}>
              {name}
            </MenuItem>
          ))}
        </Select>
      </div>
    </div>
  );
};
