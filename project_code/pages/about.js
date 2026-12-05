// Start Imports
import React from "react";
import { Card, CardContent, Typography } from "@mui/material";
import TopNavbar from "../components/TopNavbar/TopNavbar";
import Sidebar from "../components/SideBar/Sidebar";
import styles from "../styles/About.module.css";
import Image from "next/image";
import * as Constants from "../constants";

const SECTIONS = [
  {
    title: "What it is",
    body: [
      "A marketplace for scheduled patient transportation: transfers between healthcare facilities and non-emergency medical transportation. Trips are awarded through sealed-bid auctions run by smart contracts on a public blockchain.",
    ],
  },
  {
    title: "How a trip is awarded",
    body: [
      "1. An initiator posts a tender for a trip and deposits the most it is willing to pay.",
      "2. Registered transportation providers place sealed bids while bidding is open, and reveal them afterwards.",
      "3. The lowest revealed bid wins the trip.",
      "4. The receiving facility confirms the arrival, and the contract pays the provider the amount of its bid.",
    ],
  },
  {
    title: "Roles",
    body: [
      Constants.POLICE + ": the transportation hirer. Posts tenders and funds them.",
      Constants.AMBULANCE + ": a transportation provider. Bids on tenders and carries out the trips it wins.",
      Constants.HOSPITAL + ": the delivery verifier. Confirms that a patient has arrived.",
      Constants.ADMIN + ": registers the other accounts.",
    ],
  },
  {
    title: "What is public",
    body: [
      "The blockchain records a tender's dates and amounts, the wallet addresses involved, and a commitment to the trip record. The pick-up address and the level of care stay in an off-chain database. They are shown to the initiator that posted the tender and to the providers that can bid on it, and each page checks them against the commitment.",
    ],
  },
];

export default function about() {
  return (
    <div>
      <TopNavbar />
      <div className={styles.collector}>
        <Sidebar />
        <div className={styles.container}>
          <h1>{Constants.PROJECT_NAME}</h1>
          <Image
            src="/AISLogo.png"
            alt={Constants.PROJECT_ABR + " Logo"}
            width="150"
            height="150"
          />
          {SECTIONS.map((section) => (
            <Card key={section.title} className={styles.aboutCard}>
              <CardContent sx={{ textAlign: "left" }}>
                <Typography component="div" variant="h5">
                  {section.title}
                </Typography>
                {section.body.map((line) => (
                  <Typography
                    key={line}
                    variant="body1"
                    color="text.secondary"
                    component="div"
                    sx={{ marginTop: "0.5rem" }}
                  >
                    {line}
                  </Typography>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
