import { mountChrome, toast } from "../demo.js";

mountChrome("clean");

const survey = document.getElementById("survey");
document.getElementById("survey-dismiss").addEventListener("click", () => survey.remove());
document.getElementById("survey-start").addEventListener("click", () => {
  survey.remove();
  toast("Thanks — the survey opens in your email.");
});
