import React from "react";
import styles from "../../styles/Landing.module.css";
import * as Constants from "../../constants";

export default function Hero() {
  return (
    <div>
      <div className={styles.headerHero}>
        <div>
          <h1 className={styles.headerTitle}>{Constants.PROJECT_NAME}</h1>
          <p className={styles.headerDesc}>
            Blockchain for Scheduled Patient Transportation
          </p>
        </div>
        <img
          src="/service-banner.png"
          className={styles.headerImg}
        ></img>
      </div>
    </div>
  );
}
