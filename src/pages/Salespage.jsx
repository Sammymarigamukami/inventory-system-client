import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import TopNavbar from "../Components/TopNavbar";
import { IoMdAdd } from "react-icons/io";
import { MdClose } from "react-icons/md";
import { FiSearch } from "react-icons/fi";
import { HiDownload } from "react-icons/hi";
import { useDispatch, useSelector } from "react-redux";
import { gettingallproducts } from "../features/productSlice";
import FormattedTime from "../lib/FormattedTime ";
import {
  CreateSales,
  gettingallSales,
  EditSales,
  searchsalesdata,
} from "../features/salesSlice";
import SalesChart from "../lib/Salesgraph";
import toast from "react-hot-toast";
import * as XLSX from "xlsx";

const API_BASE = "http://localhost:8000";

function deriveInitialStatuses(paymentMethod) {
  if (paymentMethod === "mpesa") {
    return {
      paymentStatus: "pending",
      status: "pending",
    };
  }
  return {
    paymentStatus: "paid",
    status: "completed",
  };
}

function Salespage() {
  const { getallsales, searchdata } = useSelector((state) => state.sales);
  const { getallproduct } = useSelector((state) => state.product);

  const dispatch = useDispatch();
  const [query, setquery] = useState("");

  const [name, setName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [salePhones, setSalePhones] = useState({});
  const [Product, setProduct] = useState("");
  const [Payment, setPayment] = useState("");
  const [Price, setPrice] = useState("");
  const [quantity, setQuantity] = useState("");
  const [isFormVisible, setIsFormVisible] = useState(false);
  const [selectedSales, setselectedSales] = useState(null);
  const [stkLoadingId, setStkLoadingId] = useState(null);
  const [activeCheckoutId, setActiveCheckoutId] = useState("");

  const pollTimerRef = useRef(null);
  const computedTotal = (Number(Price) || 0) * (Number(quantity) || 0);

  useEffect(() => {
    dispatch(gettingallproducts());
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [dispatch]);

  useEffect(() => {
    if (query.trim() !== "") {
      const repeatTimeout = setTimeout(() => {
        dispatch(searchsalesdata(query));
      }, 500);
      return () => clearTimeout(repeatTimeout);
    } else {
      dispatch(gettingallSales());
    }
  }, [query, dispatch]);

  const handleProductSelect = (productId) => {
    setProduct(productId);
    const found = getallproduct?.find((p) => p._id === productId);
    if (found && (found.Price ?? found.price) !== undefined) {
      setPrice(found.Price ?? found.price);
    }
  };

  const startAutoStatusPoll = (saleId, checkoutRequestId) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);

    let attempts = 0;
    const maxAttempts = 18; // ~90s at 5s interval

    pollTimerRef.current = setInterval(async () => {
      attempts += 1;
      try {
        const { data } = await axios.post(`${API_BASE}/api/mpesa/check-status`, {
          saleId,
          checkoutRequestId: checkoutRequestId || undefined,
        });

        if (data.status === "completed") {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          toast.success(`Payment confirmed (${data.transactionReference || "Paid"})`);
          dispatch(gettingallSales());
        } else if (data.status === "failed" || attempts >= maxAttempts) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          if (data.status === "failed") {
            toast.error("M-Pesa payment failed or cancelled");
            dispatch(gettingallSales());
          }
        }
      } catch {
        if (attempts >= maxAttempts) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
      }
    }, 5000);
  };

  const triggerStkPush = async ({ saleId, amount, phone, customerName }) => {
    const cleanPhone = String(phone || "").trim();
    if (!cleanPhone) {
      toast.error("Enter customer M-Pesa phone number (e.g. 0712345678)");
      return null;
    }

    const { data } = await axios.post(`${API_BASE}/api/mpesa/stkpush`, {
      phoneNumber: cleanPhone,
      amount: Number(amount),
      saleId,
      accountReference: `SALE-${String(saleId).slice(-6)}`,
      transactionDesc: `Sale - ${customerName || "Customer"}`,
    });

    if (saleId) {
      setSalePhones((prev) => ({ ...prev, [saleId]: cleanPhone }));
    }
    setActiveCheckoutId(data.checkoutRequestId || "");
    toast.success(data.message || "STK Push sent to phone");

    if (saleId) {
      startAutoStatusPoll(saleId, data.checkoutRequestId);
    }

    return data;
  };

  const handleCheckStkStatus = async (sale) => {
    try {
      setStkLoadingId(sale._id);
      const { data } = await axios.post(`${API_BASE}/api/mpesa/check-status`, {
        saleId: sale._id,
        checkoutRequestId: activeCheckoutId || undefined,
      });

      if (data.status === "completed") {
        toast.success(`Paid (${data.transactionReference || "Confirmed"})`);
        dispatch(gettingallSales());
      } else if (data.status === "failed") {
        toast.error("M-Pesa payment failed or cancelled");
        dispatch(gettingallSales());
      } else {
        toast("Payment still pending — ask customer to enter PIN", { icon: "⏳" });
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not check M-Pesa status");
    } finally {
      setStkLoadingId(null);
    }
  };

  const handleSendStkForRow = async (sale) => {
    const existingPhone = salePhones[sale._id] || sale.phoneNumber || phoneNumber || "2547";
    const promptPhone = window.prompt(
      `Enter M-Pesa phone number for ${sale.customerName} (Ksh ${sale.totalAmount}):`,
      existingPhone
    );
    if (!promptPhone) return;

    try {
      setStkLoadingId(sale._id);
      await triggerStkPush({
        saleId: sale._id,
        amount: sale.totalAmount,
        phone: promptPhone,
        customerName: sale.customerName,
      });
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send STK Push");
    } finally {
      setStkLoadingId(null);
    }
  };

  const handleEditSubmit = async (event) => {
    event.preventDefault();
    if (!selectedSales) return;

    const isNewPendingMpesa =
      Payment === "mpesa" && selectedSales.paymentStatus !== "paid";

    const nextPaymentStatus = isNewPendingMpesa
      ? "pending"
      : Payment !== "mpesa" && selectedSales.paymentStatus !== "paid"
      ? "paid"
      : selectedSales.paymentStatus || "pending";

    const nextOrderStatus =
      selectedSales.status === "cancelled"
        ? "cancelled"
        : nextPaymentStatus === "paid"
        ? "completed"
        : "pending";

    const updatedData = {
      customerName: name.trim(),
      products: {
        product: Product,
        quantity: Number(quantity),
        price: Number(Price),
      },
      totalAmount: computedTotal,
      paymentMethod: Payment,
      paymentStatus: nextPaymentStatus,
      status: nextOrderStatus,
    };

    try {
      await dispatch(EditSales({ salesId: selectedSales._id, updatedData })).unwrap();
      toast.success("Sale updated successfully");

      if (isNewPendingMpesa) {
        await triggerStkPush({
          saleId: selectedSales._id,
          amount: computedTotal,
          phone: phoneNumber,
          customerName: name,
        });
      }

      setIsFormVisible(false);
      setselectedSales(null);
      resetForm();
      dispatch(gettingallSales());
    } catch (error) {
      console.error("Error updating sale:", error);
      toast.error("Failed to update sale");
    }
  };

  const submitsales = async (event) => {
    event.preventDefault();

    const { paymentStatus, status } = deriveInitialStatuses(Payment);

    const salesData = {
      customerName: name.trim(),
      products: {
        product: Product,
        quantity: Number(quantity),
        price: Number(Price),
      },
      totalAmount: computedTotal,
      paymentMethod: Payment,
      paymentStatus,
      status,
    };

    try {
      const created = await dispatch(CreateSales(salesData)).unwrap();
      toast.success("Sales added successfully");

      const createdSale = created?.sale || created?.data || created;
      if (Payment === "mpesa" && createdSale?._id) {
        await triggerStkPush({
          saleId: createdSale._id,
          amount: createdSale.totalAmount ?? computedTotal,
          phone: phoneNumber,
          customerName: name,
        });
      }

      setIsFormVisible(false);
      resetForm();
      dispatch(gettingallSales());
    } catch (err) {
      console.error("Error creating sale:", err);
      toast.error("Sales add unsuccessful");
    }
  };

  const resetForm = () => {
    setName("");
    setPhoneNumber("");
    setProduct("");
    setPayment("");
    setPrice("");
    setQuantity("");
    setActiveCheckoutId("");
  };

  const handleEditClick = (sales) => {
    setselectedSales(sales);
    const prodId = sales.products?.product?._id || sales.products?.product || "";
    setName(sales.customerName || "");
    setPhoneNumber(salePhones[sales._id] || sales.phoneNumber || "");
    setProduct(prodId);
    setPayment(sales.paymentMethod || "");
    setPrice(sales.products?.price ?? "");
    setQuantity(sales.products?.quantity || "");
    setIsFormVisible(true);
  };

  const displaySales = query.trim() !== "" ? searchdata : getallsales;
  const previewStatuses = deriveInitialStatuses(Payment);

  const handleGenerateReport = () => {
    if (!displaySales || displaySales.length === 0) {
      toast.error("No transactional records found to export.");
      return;
    }

    try {
      const formattedData = displaySales.map((sale, index) => ({
        Index: index + 1,
        "Customer Name": sale?.customerName || "N/A",
        "Product Name": sale?.products?.product?.name || "Deleted Product",
        "Unit Price (Ksh)": sale?.products?.price ?? 0,
        Quantity: sale?.products?.quantity ?? 0,
        "Total Amount (Ksh)": sale?.totalAmount ?? 0,
        "Order Status": (sale?.status || "pending").toUpperCase(),
        "Payment Method": (sale?.paymentMethod || "N/A").toUpperCase(),
        "Payment Status": (sale?.paymentStatus || "pending").toUpperCase(),
        "Transaction Date": sale?.createdAt
          ? new Date(sale.createdAt).toLocaleDateString()
          : "N/A",
      }));

      const worksheet = XLSX.utils.json_to_sheet(formattedData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Sales Records");

      const maxColWidths = Object.keys(formattedData[0] || {}).map((key) => ({
        wch:
          Math.max(
            key.length,
            ...formattedData.map((row) => String(row[key] ?? "").length)
          ) + 3,
      }));
      worksheet["!cols"] = maxColWidths;

      XLSX.writeFile(
        workbook,
        `Sales_Report_${new Date().toISOString().split("T")[0]}.xlsx`
      );
      toast.success("Sales report generated successfully!");
    } catch (error) {
      console.error(error);
      toast.error("Error generating sales report");
    }
  };

  return (
    <div className="bg-base-100 min-h-screen text-base-content transition-colors duration-300">
      <TopNavbar />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-16">
        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-emerald-500 via-teal-500 to-indigo-500 bg-clip-text text-transparent">
              Sales Dashboard
            </h1>
            <p className="text-sm opacity-70 mt-1">
              Manage, search, and track transactions
            </p>
          </div>
        </div>

        <div className="p-6 rounded-2xl border border-base-300 bg-base-200/50 shadow-sm mb-8">
          <SalesChart />
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-8">
          <div className="relative w-full sm:w-96">
            <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 opacity-50 text-lg" />
            <input
              value={query}
              onChange={(e) => setquery(e.target.value)}
              type="text"
              className="w-full h-12 pl-11 pr-4 rounded-xl border border-base-300 bg-base-200/50 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              placeholder="Search product or customer..."
            />
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <button
              onClick={handleGenerateReport}
              className="w-full sm:w-auto h-12 px-6 rounded-xl bg-gradient-to-r from-indigo-500 to-blue-600 hover:from-indigo-400 hover:to-blue-500 text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/20 active:scale-95 transition-all duration-200"
            >
              <HiDownload className="text-xl" />
              <span>Generate Result</span>
            </button>

            <button
              onClick={() => {
                setIsFormVisible(true);
                setselectedSales(null);
                resetForm();
              }}
              className="w-full sm:w-auto h-12 px-6 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 active:scale-95 transition-all duration-200"
            >
              <IoMdAdd className="text-xl" />
              <span>Add New Sale</span>
            </button>
          </div>
        </div>

        {isFormVisible && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="fixed inset-0 bg-black/60 backdrop-blur-md transition-opacity"
              onClick={() => setIsFormVisible(false)}
            ></div>

            <div className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl p-6 sm:p-8 border border-base-300 bg-base-100 shadow-2xl transition-all scale-100">
              <div className="flex items-center justify-between pb-4 mb-6 border-b border-base-300">
                <div>
                  <h2 className="text-xl font-bold">
                    {selectedSales ? "Edit Transaction" : "Record New Sale"}
                  </h2>
                  <p className="text-xs opacity-70 mt-0.5">
                    Payment and order statuses update automatically
                  </p>
                </div>
                <button
                  onClick={() => setIsFormVisible(false)}
                  className="p-2 rounded-lg opacity-60 hover:opacity-100 hover:bg-base-200 transition-colors"
                >
                  <MdClose className="text-2xl" />
                </button>
              </div>

              <form
                onSubmit={selectedSales ? handleEditSubmit : submitsales}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider opacity-70 mb-1.5">
                      Customer Name
                    </label>
                    <input
                      value={name}
                      placeholder="e.g. John Doe"
                      onChange={(e) => setName(e.target.value)}
                      type="text"
                      required
                      className="w-full h-11 px-3.5 rounded-xl border border-base-300 bg-base-200/50 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider opacity-70 mb-1.5">
                      Phone Number (M-Pesa)
                    </label>
                    <input
                      value={phoneNumber}
                      placeholder="0712345678 or 2547..."
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      type="tel"
                      required={Payment === "mpesa"}
                      className="w-full h-11 px-3.5 rounded-xl border border-base-300 bg-base-200/50 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider opacity-70 mb-1.5">
                      Product
                    </label>
                    <select
                      value={Product}
                      onChange={(e) => handleProductSelect(e.target.value)}
                      required
                      className="w-full h-11 px-3.5 rounded-xl border border-base-300 bg-base-200/50 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    >
                      <option value="">Select Product</option>
                      {getallproduct?.map((product) => (
                        <option key={product._id} value={product._id}>
                          {product.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider opacity-70 mb-1.5">
                      Unit Price (Ksh)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={Price}
                      required
                      onChange={(e) => setPrice(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-base-300 bg-base-200/50 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-medium"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider opacity-70 mb-1.5">
                      Quantity
                    </label>
                    <input
                      type="number"
                      min="1"
                      placeholder="1"
                      value={quantity}
                      required
                      onChange={(e) => setQuantity(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-base-300 bg-base-200/50 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider opacity-70 mb-1.5">
                      Payment Method
                    </label>
                    <select
                      className="w-full h-11 px-3.5 rounded-xl border border-base-300 bg-base-200/50 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      value={Payment}
                      required
                      onChange={(e) => setPayment(e.target.value)}
                    >
                      <option value="">Method</option>
                      <option value={"cash"}>Cash</option>
                      <option value={"creditcard"}>Credit Card</option>
                      <option value={"banktransfer"}>Bank Transfer</option>
                      <option value={"mpesa"}>M-Pesa</option>
                    </select>
                  </div>
                </div>

                <div className="px-4 py-3 rounded-xl bg-base-200/70 border border-base-300 text-sm space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="opacity-70 font-medium">Total Amount:</span>
                    <span className="font-bold text-emerald-500">
                      Ksh {computedTotal.toLocaleString()}
                    </span>
                  </div>
                  {Payment && (
                    <div className="flex items-center justify-between text-xs opacity-75">
                      <span>Auto Statuses:</span>
                      <span className="font-semibold capitalize">
                        Pay: {selectedSales ? selectedSales.paymentStatus : previewStatuses.paymentStatus} · Order:{" "}
                        {selectedSales ? selectedSales.status : previewStatuses.status}
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  className="w-full h-12 mt-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-semibold text-sm shadow-lg shadow-emerald-500/20 active:scale-98 transition-all duration-200"
                >
                  {selectedSales
                    ? "Save Changes"
                    : Payment === "mpesa"
                    ? "Create Sale & Send STK Push"
                    : "Create Transaction"}
                </button>
              </form>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-base-300 bg-base-100 overflow-hidden shadow-sm">
          <div className="px-6 py-4 border-b border-base-300">
            <h2 className="text-lg font-bold">Recent Transactions</h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-base-300 bg-base-200/60 font-semibold opacity-80">
                  <th className="px-5 py-3.5">#</th>
                  <th className="px-5 py-3.5">Customer</th>
                  <th className="px-5 py-3.5">Product Details</th>
                  <th className="px-5 py-3.5">Total Amount</th>
                  <th className="px-5 py-3.5">Order Status</th>
                  <th className="px-5 py-3.5">Date</th>
                  <th className="px-5 py-3.5">Payment</th>
                  <th className="px-5 py-3.5">Pay Status</th>
                  <th className="px-5 py-3.5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-base-300">
                {Array.isArray(displaySales) && displaySales.length > 0 ? (
                  displaySales.map((sales, index) => (
                    <tr
                      key={sales?._id}
                      className="hover:bg-base-200/40 transition-colors"
                    >
                      <td className="px-5 py-4 font-mono text-xs opacity-60">
                        {index + 1}
                      </td>
                      <td className="px-5 py-4 font-medium">
                        {sales?.customerName}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-col">
                          <span className="font-medium text-base-content/90">
                            {sales.products?.product?.name || "Deleted Product"}
                          </span>
                          <span className="text-xs opacity-60">
                            Ksh{sales.products?.price ?? 0} ×{" "}
                            {sales.products?.quantity ?? 0} unit(s)
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-4 font-semibold text-emerald-500">
                        Ksh{sales?.totalAmount}
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
                            sales?.status === "completed"
                              ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
                              : sales?.status === "pending"
                              ? "bg-amber-500/10 text-amber-500 border border-amber-500/20"
                              : "bg-rose-500/10 text-rose-500 border border-rose-500/20"
                          }`}
                        >
                          {sales?.status || "pending"}
                        </span>
                      </td>
                      <td className="px-5 py-4 opacity-70 text-xs">
                        <FormattedTime timestamp={sales?.createdAt} />
                      </td>
                      <td className="px-5 py-4 opacity-70 capitalize">
                        {sales?.paymentMethod}
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
                            sales?.paymentStatus === "paid"
                              ? "bg-teal-500/10 text-teal-500 border border-teal-500/20"
                              : "bg-amber-500/10 text-amber-500 border border-amber-500/20"
                          }`}
                        >
                          {sales?.paymentStatus || "pending"}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-center">
                        <div className="inline-flex items-center gap-2">
                          {sales?.paymentMethod === "mpesa" &&
                            sales?.paymentStatus !== "paid" && (
                              <>
                                <button
                                  disabled={stkLoadingId === sales._id}
                                  onClick={() => handleSendStkForRow(sales)}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 hover:bg-emerald-600 hover:text-white transition-all text-xs font-semibold disabled:opacity-50"
                                >
                                  {stkLoadingId === sales._id ? "..." : "STK Push"}
                                </button>
                                <button
                                  disabled={stkLoadingId === sales._id}
                                  onClick={() => handleCheckStkStatus(sales)}
                                  className="px-3 py-1.5 rounded-lg bg-teal-500/15 text-teal-500 border border-teal-500/30 hover:bg-teal-600 hover:text-white transition-all text-xs font-semibold disabled:opacity-50"
                                >
                                  Check
                                </button>
                              </>
                            )}
                          <button
                            onClick={() => handleEditClick(sales)}
                            className="px-4 py-1.5 rounded-lg bg-indigo-500/10 text-indigo-500 border border-indigo-500/20 hover:bg-indigo-600 hover:text-white transition-all text-xs font-semibold active:scale-95"
                          >
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="9" className="text-center py-12 opacity-50">
                      No transactions match your query.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Salespage;