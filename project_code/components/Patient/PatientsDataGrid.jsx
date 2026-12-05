import React from 'react';
import { DataGrid, GridToolbar } from '@mui/x-data-grid';
import { useState } from 'react';
import Popup from '../Popup/Popup';
import VerifyDelivery from "../Popup/VerifyDelivery";

// A delivery verifier is shown no trip record (no pick-up address and no
// level of care): it confirms an arrival by the tender's id.
const columns = [
    { field: 'tenderId', headerName: 'Tender ID', width: 100, sortable: true},
    { field: 'provider', headerName: 'Transportation Provider', width: 400, sortable: true},
    { field: "dueDate", headerName: 'Delivery Due', width: 175, sortable: true}
  ];

// when the arrival was confirmed, as recorded by the contract next to the due date
const deliveredColumns = [
    ...columns,
    { field: "deliveryDate", headerName: 'Delivery Confirmed', width: 225, sortable: true}
  ];

/**
 * Creates the table of the trips a facility is the delivery verifier of.
 * @param {*} data the trips, taken from the tenders on chain (pages/facility.js)
 * @param {*} arrival Boolean -if true, the patient is on the way and the option to confirm the arrival is given
 * @param {*} delivered Boolean -if true, the patients have arrived and the table shows when that was confirmed
 */
export default function PatientsDataGrid({data, arrival, delivered}) {
    const [rowPopup, setRowPopup] = useState(false);
    const [row, setRow] = useState(0);

    // change the popup status
    function performPopup(row) {
        setRowPopup(true);
        setRow(row);
    }

    return (
        <div style={{ height: 400, width: '100%' }}>
            <DataGrid
                sx = {{
                    '.MuiTablePagination-displayedRows': {
                    'margin-top': '1em',
                    'margin-bottom': '1em'
                },
                '.MuiTablePagination-displayedRows, .MuiTablePagination-selectLabel': {
                    'margin-top': '1em',
                    'margin-bottom': '1em'
                },

                boxShadow: 2,
                border: 2,
                borderColor: '#ffc400',
                }}
                onRowClick={(row) =>{
                    performPopup(row);
                }}
                rows={data}
                columns={delivered ? deliveredColumns : columns}
                initialState={{
                    sorting: {
                      sortModel: [{ field: 'tenderId', sort: 'asc' }],
                    },
                    pagination: { paginationModel: { pageSize: 10 } },
                }}
                disableDensitySelector
                disableColumnMenu
                density='standard'
                slots={{ toolbar: GridToolbar }}
                componentsProps={{
                    toolbar: {
                        showQuickFilter: true,
                        quickFilterProps: { debounceMs: 500 },
                        csvOptions: { disableToolbarButton: true },
                        printOptions: { disableToolbarButton: true },
                    },
                  }}
                pageSize={10}
                pageSizeOptions={[5, 10, 25]}
                checkboxSelection={false}
                autoHeight
            />
            {(function () {
                if (arrival) {
                    return (
                        <div>
                            <Popup trigger={rowPopup} setTrigger={setRowPopup}>
                                <VerifyDelivery row={row} setTrigger={setRowPopup}></VerifyDelivery>
                            </Popup>
                        </div>
                    )
                }
            })()}
        </div>

  );
}
