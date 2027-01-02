import Error from "next/error";

// Custom error page (Sentry reporting removed Jan 2027 — the default Next.js error page).
const CustomErrorComponent = (props) => <Error statusCode={props.statusCode} />;

CustomErrorComponent.getInitialProps = (contextData) => Error.getInitialProps(contextData);

export default CustomErrorComponent;